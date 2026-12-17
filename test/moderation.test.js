const { startApp, users } = require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const store = require('../src/bot/moderationStore');
const {
  createModeration, findViolation, findLinks, permit, PERMIT_MS,
} = require('../src/bot/moderation');
const regulars = require('../src/bot/regularStore');
const channelStore = require('../src/bot/channelStore');
const moderators = require('../src/moderatorStore');
const { handleChatMessage } = require('../src/bot/chatCommands');
const { apiRouter } = require('../src/api');
const { configureLayout } = require('../src/layout');
const { setupAuth } = require('../src/auth');
const { setupPages } = require('../src/pages');

const normal = users.normal;
const CH = normal.id;

// A chat message. fragments: Twitch's parts of it ({ type: 'text'|'emote', text }).
function message(text, { badges = [], login = 'viewer', fragments } = {}) {
  return {
    broadcaster_user_id: CH,
    broadcaster_user_login: normal.login,
    message_id: 'm1',
    chatter_user_id: '77',
    chatter_user_login: login,
    chatter_user_name: login,
    badges,
    message: { text, fragments: fragments || [{ type: 'text', text }] },
  };
}

// Every filter on, with its defaults (and some banned words).
function allOn(changes = {}) {
  return store.FILTER_TYPES.map((type) => ({ ...store.getFilter(CH, type), enabled: true, ...changes[type] }));
}

// ---------- Settings ----------

const ladder = (...steps) => steps.map((step) => (typeof step === 'number' ? { action: 'timeout', seconds: step } : { action: step }));

test('store: every filter starts off; changes are checked', () => {
  assert.deepEqual(store.listFilters('999').map((f) => [f.type, f.enabled]),
    [['links', false], ['caps', false], ['words', false], ['emotes', false]]);
  assert.deepEqual(store.getFilter('999', 'caps').punishments, ladder('warn', 60), 'a warning, then a minute');

  const links = store.updateFilter(CH, 'links', {
    enabled: true, allowedDomains: ['https://www.YouTube.com/watch', 'youtube.com', ''], exempt: ['subscriber', 'vip'],
  });
  assert.deepEqual(links.allowedDomains, ['youtube.com']);
  assert.deepEqual(links.exempt, ['vip', 'subscriber'], 'in the standard order');
  assert.equal(links.forgetAfter, 10080, 'defaults kept: a week');

  assert.throws(() => store.updateFilter(CH, 'nope', { enabled: true }), (err) => err.status === 404);
  assert.throws(() => store.updateFilter(CH, 'caps', { percent: 101 }), /percentage/);
  assert.throws(() => store.updateFilter(CH, 'caps', { punishments: [] }), /1 to 10/);
  assert.throws(() => store.updateFilter(CH, 'caps', { punishments: [{ action: 'explode' }] }), /warn, timeout, ban/);
  assert.throws(() => store.updateFilter(CH, 'caps', { punishments: ladder(1209601) }), /timeout/);
  assert.throws(() => store.updateFilter(CH, 'links', { other: { punishments: ladder('warn'), message: 'x'.repeat(301) } }), /too long/);
  assert.throws(() => store.updateFilter(CH, 'links', { exempt: ['moderator'] }), /exempt/);
  assert.throws(() => store.updateFilter(CH, 'links', { forgetAfter: 0 }), /Forget/);
  assert.throws(() => store.updateFilter(CH, 'links', { forgetAfter: 525601 }), /Forget/);
  assert.equal(store.updateFilter(CH, 'links', { forgetAfter: 525600 }).forgetAfter, 525600, 'a year is fine');
  assert.throws(() => store.updateFilter(CH, 'words', { lists: [{ name: '', words: [], punishments: ladder('warn') }] }), /name/);
  assert.throws(() => store.updateFilter(CH, 'words', {}), /Nothing/);
  store.updateFilter(CH, 'links', { enabled: false, exempt: [] });
});

test('store: lists keep their id; new lists get one; sites and words are cleaned', () => {
  const words = store.updateFilter(CH, 'words', { lists: [
    { id: 'banned', name: 'Mild', words: [' Darn ', 'darn', ''], punishments: ladder('warn', 60), message: '' },
    { name: 'Severe', words: ['awful'], punishments: ladder('ban'), message: '{user}: {punishment}' },
  ] });
  assert.equal(words.lists[0].id, 'banned');
  assert.deepEqual(words.lists[0].words, ['darn']);
  assert.match(words.lists[1].id, /^[0-9a-f]{8}$/);
  const links = store.updateFilter(CH, 'links', { lists: [{ name: 'Scams', domains: ['https://www.Scam.xyz/free'], strict: 1, punishments: ladder('ban') }] });
  assert.deepEqual([links.lists[0].domains, links.lists[0].strict], [['scam.xyz'], true]);
  store.updateFilter(CH, 'words', { lists: [] });
  store.updateFilter(CH, 'links', { lists: [] });
});

test('store: settings from before punishment ladders are read in the new shape', () => {
  const { db } = require('../src/db');
  const save = (type, enabled, settings) => db.prepare('INSERT OR REPLACE INTO moderation_filters (channel_id, type, enabled, settings) VALUES (?, ?, ?, ?)')
    .run('old', type, enabled, JSON.stringify(settings));
  save('links', 1, {
    exempt: [], timeout: 0, message: 'no links', allowedDomains: ['a.com'],
    blockedDomains: ['scam.xyz'], blockedAction: 'ban', blockedTimeout: 600, blockedMessage: 'bye',
  });
  save('words', 1, { exempt: ['vip'], timeout: 300, message: 'no!', words: ['heck'] });
  save('caps', 0, { exempt: [], timeout: 120, message: 'shh', minLength: 10, percent: 80 });

  const links = store.getFilter('old', 'links');
  assert.deepEqual(links.other, { punishments: ladder('warn'), message: 'no links' });
  assert.deepEqual(links.lists, [{ id: 'blocked', name: 'Blocked sites', domains: ['scam.xyz'], strict: true, punishments: ladder('ban'), message: 'bye' }]);
  assert.equal('timeout' in links, false);
  const words = store.getFilter('old', 'words');
  assert.deepEqual(words.lists.map((l) => [l.words, l.punishments, l.message]), [[['heck'], ladder('warn', 300), 'no!']]);
  assert.deepEqual(words.exempt, ['vip']);
  assert.deepEqual(store.getFilter('old', 'caps').punishments, ladder('warn', 120));
});

// ---------- Finding what breaks a rule ----------

const ruleKey = (event, filters, now) => findViolation(event, filters, now)?.key ?? null;

test('links: websites are caught, allowed sites and !permit are not', () => {
  assert.deepEqual(findLinks('go to WWW.Example.com/x and https://evil.test/y'), ['example.com', 'evil.test']);
  assert.deepEqual(findLinks('file.txt, e.g. this, 1.5 kg, mail a@b.com'), []);
  const filters = allOn({ links: { allowedDomains: ['youtube.com'] } });
  assert.equal(ruleKey(message('free followers at bit.ly/abc'), filters), 'links:other');
  assert.equal(ruleKey(message('watch m.youtube.com/x'), filters), null);
  permit(CH, 'viewer', 1000);
  assert.equal(ruleKey(message('bit.ly/abc'), filters, 1000 + PERMIT_MS - 1), null, 'permitted');
  assert.equal(ruleKey(message('bit.ly/abc'), filters, 1000 + PERMIT_MS), 'links:other', 'permit over');
});

test('links: a site on a list gets that list\'s rule; strict lists catch everyone, also with the filter off', () => {
  const lists = [
    { id: 'shady', name: 'Shady', domains: ['bit.ly'], strict: false, punishments: ladder(600), message: '' },
    { id: 'scam', name: 'Scams', domains: ['scam.xyz', 'youtube.com'], strict: true, punishments: ladder('ban'), message: '' },
  ];
  const filters = allOn({ links: { allowedDomains: ['youtube.com'], lists, exempt: ['vip'] } });
  assert.equal(ruleKey(message('bit.ly/x'), filters), 'links:shady');
  assert.equal(findViolation(message('bit.ly/x'), filters).label, 'Links: Shady');
  assert.equal(ruleKey(message('get.scam.xyz now'), filters), 'links:scam', 'subdomains too');
  assert.equal(ruleKey(message('youtube.com/x'), filters), 'links:scam', 'a list beats allowed');
  assert.equal(ruleKey(message('bit.ly/x', { badges: [{ set_id: 'vip' }] }), filters), null, 'VIPs skipped');
  assert.equal(ruleKey(message('scam.xyz', { badges: [{ set_id: 'vip' }] }), filters), 'links:scam', 'strict: not skipped');
  assert.equal(ruleKey(message('scam.xyz', { badges: [{ set_id: 'moderator' }] }), filters), null, 'moderators never');

  const off = filters.map((f) => ({ ...f, enabled: false }));
  assert.equal(ruleKey(message('bit.ly/x'), off), null);
  assert.equal(ruleKey(message('scam.xyz'), off), 'links:scam', 'strict works while off');
  permit(CH, 'viewer', 5000);
  assert.equal(ruleKey(message('scam.xyz'), filters, 5001), 'links:scam', 'strict ignores !permit');
});

test('caps: mostly capitals, long enough; emotes do not count', () => {
  const filters = allOn();
  assert.equal(ruleKey(message('WHY IS THIS SO HARD TO PLAY'), filters), 'caps');
  assert.equal(ruleKey(message('GG WP'), filters), null, 'too short');
  assert.equal(ruleKey(message('This Is Fine Thank You All'), filters), null);
  const emotes = [{ type: 'emote', text: 'LUL' }, { type: 'text', text: ' that was a great play honestly ' }, { type: 'emote', text: 'KEKW' }];
  assert.equal(ruleKey(message('LUL that was a great play honestly KEKW', { fragments: emotes }), filters), null);
});

const wordLists = (...lists) => lists.map(([id, words, strict = false]) => ({
  id, name: id, words, strict, punishments: ladder('warn'), message: '',
}));

test('words: whole words or phrases, any case; the first list with a match counts', () => {
  const filters = allOn({ words: { lists: wordLists(['mild', ['badword', 'very bad']], ['severe', ['awful', 'badword']]) } });
  assert.equal(ruleKey(message('that is a BadWord!'), filters), 'words:mild');
  assert.equal(ruleKey(message('this is Very   Bad'), filters), 'words:mild');
  assert.equal(ruleKey(message('how awful'), filters), 'words:severe');
  assert.equal(ruleKey(message('badwording is fine'), filters), null);
});

test('emotes: more than the maximum', () => {
  const filters = allOn({ emotes: { max: 3 } });
  const emote = { type: 'emote', text: 'Kappa' };
  assert.equal(ruleKey(message('x', { fragments: [emote, emote, emote] }), filters), null);
  assert.equal(ruleKey(message('x', { fragments: [emote, emote, emote, emote] }), filters), 'emotes');
});

test('the streamer and moderators are never checked; groups can be skipped', () => {
  const filters = allOn({ words: { lists: wordLists(['w', ['badword']]), exempt: ['vip', 'regular'] } });
  assert.equal(ruleKey(message('badword', { badges: [{ set_id: 'broadcaster' }] }), filters), null);
  assert.equal(ruleKey(message('badword', { badges: [{ set_id: 'moderator' }] }), filters), null);
  assert.equal(ruleKey(message('badword', { badges: [{ set_id: 'vip' }] }), filters), null);
  assert.equal(ruleKey(message('badword', { badges: [{ set_id: 'subscriber' }] }), filters), 'words:w');
  regulars.addRegular(CH, 'old_friend', 'x');
  assert.equal(ruleKey(message('badword', { login: 'old_friend' }), filters), null);
  regulars.removeRegular(CH, 'old_friend');
});

// ---------- What the bot does ----------

function fakeActions({ canDelete = true, canTimeout = true } = {}) {
  const done = [];
  return {
    done,
    actions: {
      deleteMessage: async (ch, id) => { done.push(`delete ${id}`); return canDelete; },
      timeout: async (ch, user, seconds, reason) => { done.push(`${seconds === null ? 'ban' : `timeout ${seconds}`} ${user} (${reason})`); return canTimeout; },
      say: (ch, text) => done.push(`say ${text}`),
    },
  };
}

test('the punishment ladder: 1st, 2nd, 3rd time, then the last one repeats', async () => {
  store.updateFilter(CH, 'words', { enabled: true, forgetAfter: 10, lists: [
    { id: 'mild', name: 'Mild', words: ['heck'], punishments: ladder('warn', 300, 'ban'), message: '{user} gets {punishment}.' },
  ] });
  const clock = { now: 1e9 };
  const { done, actions } = fakeActions();
  const moderation = createModeration(actions, () => clock.now);

  assert.equal(await moderation.check(message('hello')), false);
  for (let i = 0; i < 4; i++) {
    assert.equal(await moderation.check(message('heck')), true);
    clock.now += 60000;
  }
  assert.deepEqual(done, [
    'delete m1', 'say viewer gets a warning.',
    'delete m1', 'timeout 300 77 (Banned words: Mild (KjeldBot))', 'say viewer gets a 5 minute timeout.',
    'delete m1', 'ban 77 (Banned words: Mild (KjeldBot))', 'say viewer gets a ban.',
    'delete m1', 'ban 77 (Banned words: Mild (KjeldBot))', 'say viewer gets a ban.',
  ]);
  assert.deepEqual(moderation.recentActions(CH).map((r) => r.action),
    ['4th time: ban', '3rd time: ban', '2nd time: 5 minute timeout', '1st time: warning']);
  assert.equal(moderation.recentActions(CH)[0].filter, 'Banned words: Mild');
});

test('offences are forgotten after forgetAfter, counted per list, and survive a restart', async () => {
  store.updateFilter(CH, 'words', { enabled: true, forgetAfter: 60, lists: [
    { id: 'a', name: 'A', words: ['aaa'], punishments: ladder('warn', 60), message: '' },
    { id: 'b', name: 'B', words: ['bbb'], punishments: ladder('warn', 60), message: '' },
  ] });
  const clock = { now: 2e9 };
  const { done, actions } = fakeActions();
  await createModeration(actions, () => clock.now).check(message('aaa'));
  clock.now += 59 * 60000;
  await createModeration(actions, () => clock.now).check(message('bbb')); // Another list: its 1st time.
  await createModeration(actions, () => clock.now).check(message('aaa')); // New moderation (a restart): still the 2nd time.
  clock.now += 61 * 60000;
  await createModeration(actions, () => clock.now).check(message('aaa')); // Forgotten: the 1st time again.
  assert.deepEqual(done.filter((d) => !d.startsWith('delete')), ['timeout 60 77 (Banned words: A (KjeldBot))']);
  store.updateFilter(CH, 'words', { enabled: false, lists: [] });
});

test('without permission it says so in the list; an empty message says nothing', async () => {
  store.updateFilter(CH, 'caps', { enabled: true, punishments: ladder(60), message: '' });
  const { done, actions } = fakeActions({ canDelete: false, canTimeout: false });
  const moderation = createModeration(actions, () => 3e9);
  await moderation.check(message('THIS IS WAY TOO LOUD FOR ME'));
  assert.equal(done.some((d) => d.startsWith('say')), false);
  assert.equal(moderation.recentActions(CH)[0].action,
    '1st time: could not give a 1 minute timeout: no permission, could not delete: no permission');
  store.updateFilter(CH, 'caps', { enabled: false });
});

test('!permit: for moderators, gives 60 seconds', async () => {
  const replies = [];
  const say = async (text) => { replies.push(text); };
  await handleChatMessage({ ...message('!permit @Linker'), badges: [] }, say);
  assert.deepEqual(replies, [], 'viewers cannot');
  await handleChatMessage({ ...message('!permit @Linker'), chatter_user_name: 'Mod', badges: [{ set_id: 'moderator' }] }, say);
  assert.deepEqual(replies, ['@Mod linker may post a link in the next 60 seconds.']);
  const filters = allOn();
  assert.equal(findViolation(message('bit.ly/x', { login: 'linker' }), filters), null);
});

// ---------- API and page ----------

let app;
test.before(async () => {
  configureLayout({ version: '9.9.9', liveReloadScript: '' });
  channelStore.addChannel(normal);
  moderators.addModerator(normal, 'mod_only', ['moderation']);
  app = await startApp((a) => {
    setupAuth(a, 3000);
    a.use('/api', apiRouter);
    setupPages(a);
  });
});
test.after(() => app.close());

test('api: filters, status and changes; moderators need the Moderation permission', async () => {
  const result = await (await app.request('/api/moderation', { as: 'normal' })).json();
  assert.deepEqual(result.filters.map((f) => f.type), ['links', 'caps', 'words', 'emotes']);
  assert.deepEqual(result.streamerAllowed, { deleteMessages: false, timeouts: false });
  assert.deepEqual(result.recent, []);

  const put = await app.request('/api/moderation/caps?channel=normal_user', {
    as: 'modOnly', method: 'PUT', body: { enabled: true, percent: 80 },
  });
  assert.equal(put.status, 200);
  assert.equal((await put.json()).filter.percent, 80);
  assert.equal((await app.request('/api/moderation/caps', { as: 'normal', method: 'PUT', body: { percent: 0 } })).status, 400);
  assert.equal((await app.request('/api/moderation', { as: 'other' })).status, 200, 'their own channel');
  assert.equal((await app.request('/api/moderation?channel=normal_user', { as: 'other' })).status, 403);
  store.updateFilter(CH, 'caps', { enabled: false });
});

test('page: /<you>/moderation, in the menu', async () => {
  const html = await (await app.request('/normal_user/moderation', { as: 'normal' })).text();
  assert.match(html, /id="filters"/);
  assert.match(html, /href="\/normal_user\/moderation" aria-current="page"/);
  assert.equal((await app.request('/normal_user/moderation', { as: 'other' })).status, 404);
});

test('page: one page per filter, under Moderation', async () => {
  const res = await app.request('/normal_user/moderation/links', { as: 'normal' });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /<h1>Links<\/h1>/);
  assert.match(html, /data-type="links"/);
  assert.match(html, /href="\/normal_user\/moderation" aria-current="page"/); // Menu: still Moderation.
  assert.equal((await app.request('/normal_user/moderation/CAPS', { as: 'normal' })).status, 200);
  assert.equal((await app.request('/normal_user/moderation/nope', { as: 'normal' })).status, 404);
  assert.equal((await app.request('/normal_user/moderation/links', { as: 'modOnly' })).status, 200);
  assert.equal((await app.request('/normal_user/moderation/links', { as: 'other' })).status, 404);
});
