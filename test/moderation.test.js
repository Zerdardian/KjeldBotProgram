const { startApp, users } = require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const store = require('../src/bot/moderationStore');
const {
  createModeration, findViolation, findLinks, permit, PERMIT_MS, STRIKE_WINDOW_MS,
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

test('store: every filter starts off; changes are checked', () => {
  assert.deepEqual(store.listFilters('999').map((f) => [f.type, f.enabled]),
    [['links', false], ['caps', false], ['words', false], ['emotes', false]]);

  const links = store.updateFilter(CH, 'links', {
    enabled: true, allowedDomains: ['https://www.YouTube.com/watch', 'youtube.com', ''], exempt: ['subscriber', 'vip'],
  });
  assert.deepEqual(links.allowedDomains, ['youtube.com']);
  assert.deepEqual(links.exempt, ['vip', 'subscriber'], 'in the standard order');
  assert.equal(links.enabled, true);
  assert.equal(links.timeout, 60, 'defaults kept');

  assert.throws(() => store.updateFilter(CH, 'nope', { enabled: true }), (err) => err.status === 404);
  assert.throws(() => store.updateFilter(CH, 'caps', { percent: 101 }), /percentage/);
  assert.throws(() => store.updateFilter(CH, 'links', { timeout: 1209601 }), /timeout/);
  assert.throws(() => store.updateFilter(CH, 'links', { exempt: ['moderator'] }), /exempt/);
  assert.throws(() => store.updateFilter(CH, 'words', { message: ' ' }), /empty/);
  assert.throws(() => store.updateFilter(CH, 'words', {}), /Nothing/);
  store.updateFilter(CH, 'links', { enabled: false, exempt: [] });
});

// ---------- Finding what breaks a rule ----------

test('links: websites are caught, allowed sites and !permit are not', () => {
  assert.deepEqual(findLinks('go to WWW.Example.com/x and https://evil.test/y'), ['example.com', 'evil.test']);
  assert.deepEqual(findLinks('file.txt, e.g. this, 1.5 kg, mail a@b.com'), []);
  const filters = allOn({ links: { allowedDomains: ['youtube.com'] } });
  assert.equal(findViolation(message('free followers at bit.ly/abc'), filters)?.type, 'links');
  assert.equal(findViolation(message('watch m.youtube.com/x'), filters), null);
  permit(CH, 'viewer', 1000);
  assert.equal(findViolation(message('bit.ly/abc'), filters, 1000 + PERMIT_MS - 1), null, 'permitted');
  assert.equal(findViolation(message('bit.ly/abc'), filters, 1000 + PERMIT_MS)?.type, 'links', 'permit over');
});

test('caps: mostly capitals, long enough; emotes do not count', () => {
  const filters = allOn();
  assert.equal(findViolation(message('WHY IS THIS SO HARD TO PLAY'), filters)?.type, 'caps');
  assert.equal(findViolation(message('GG WP'), filters), null, 'too short');
  assert.equal(findViolation(message('This Is Fine Thank You All'), filters), null);
  const emotes = [{ type: 'emote', text: 'LUL' }, { type: 'text', text: ' that was a great play honestly ' }, { type: 'emote', text: 'KEKW' }];
  assert.equal(findViolation(message('LUL that was a great play honestly KEKW', { fragments: emotes }), filters), null);
});

test('words: whole words or phrases, any case', () => {
  const filters = allOn({ words: { words: ['badword', 'very bad'] } });
  assert.equal(findViolation(message('that is a BadWord!'), filters)?.type, 'words');
  assert.equal(findViolation(message('this is Very   Bad'), filters)?.type, 'words');
  assert.equal(findViolation(message('badwording is fine'), filters), null);
});

test('emotes: more than the maximum', () => {
  const filters = allOn({ emotes: { max: 3 } });
  const emote = { type: 'emote', text: 'Kappa' };
  assert.equal(findViolation(message('x', { fragments: [emote, emote, emote] }), filters), null);
  assert.equal(findViolation(message('x', { fragments: [emote, emote, emote, emote] }), filters)?.type, 'emotes');
});

test('the streamer and moderators are never checked; groups can be skipped', () => {
  const filters = allOn({ words: { words: ['badword'], exempt: ['vip', 'regular'] } });
  assert.equal(findViolation(message('badword', { badges: [{ set_id: 'broadcaster' }] }), filters), null);
  assert.equal(findViolation(message('badword', { badges: [{ set_id: 'moderator' }] }), filters), null);
  assert.equal(findViolation(message('badword', { badges: [{ set_id: 'vip' }] }), filters), null);
  assert.equal(findViolation(message('badword', { badges: [{ set_id: 'subscriber' }] }), filters)?.type, 'words');
  regulars.addRegular(CH, 'old_friend', 'x');
  assert.equal(findViolation(message('badword', { login: 'old_friend' }), filters), null);
  regulars.removeRegular(CH, 'old_friend');
});

// ---------- What the bot does ----------

function fakeActions({ canDelete = true } = {}) {
  const done = [];
  return {
    done,
    actions: {
      deleteMessage: async (ch, id) => { done.push(`delete ${id}`); return canDelete; },
      timeout: async (ch, user, seconds, reason) => { done.push(`timeout ${user} ${seconds} (${reason})`); return true; },
      say: (ch, text) => done.push(`say ${text}`),
    },
  };
}

test('first time a warning, again within 10 minutes a timeout, later a warning again', async () => {
  store.updateFilter(CH, 'words', { enabled: true, words: ['badword'], timeout: 300 });
  const clock = { now: 0 };
  const { done, actions } = fakeActions();
  const moderation = createModeration(actions, () => clock.now);

  assert.equal(await moderation.check(message('hello')), false);
  assert.equal(await moderation.check(message('badword')), true);
  clock.now += STRIKE_WINDOW_MS - 1;
  await moderation.check(message('badword again'));
  clock.now += STRIKE_WINDOW_MS;
  await moderation.check(message('badword later'));
  assert.deepEqual(done, [
    'delete m1', 'say viewer, that word is not allowed here.',
    'delete m1', 'timeout 77 300 (Banned words filter (KjeldBot))', 'say viewer, that word is not allowed here.',
    'delete m1', 'say viewer, that word is not allowed here.',
  ]);
  assert.deepEqual(moderation.recentActions(CH).map((r) => r.action), ['deleted, warned', 'timeout of 300 s', 'deleted, warned']);
  store.updateFilter(CH, 'words', { enabled: false });
});

test('timeout 0: only ever deletes; without permission it says so in the list', async () => {
  store.updateFilter(CH, 'words', { enabled: true, words: ['badword'], timeout: 0 });
  const { done, actions } = fakeActions({ canDelete: false });
  const moderation = createModeration(actions, () => 5);
  await moderation.check(message('badword'));
  await moderation.check(message('badword'));
  assert.equal(done.filter((d) => d.startsWith('timeout')).length, 0);
  assert.equal(moderation.recentActions(CH)[0].action, 'could not delete: no permission');
  store.updateFilter(CH, 'words', { enabled: false });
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

test('blocked sites: checked and cleaned like allowed sites', () => {
  const links = store.updateFilter(CH, 'links', { blockedDomains: ['https://www.Scam.example/free', 'scam.example', ''] });
  assert.deepEqual(links.blockedDomains, ['scam.example']);
  assert.throws(() => store.updateFilter(CH, 'links', { blockedAction: 'explode' }), /blockedAction/);
  assert.throws(() => store.updateFilter(CH, 'links', { blockedTimeout: 0 }), /whole number/);
  store.updateFilter(CH, 'links', { blockedDomains: [] });
});

test('blocked sites: right away, for everyone but mods, also with the filter off or !permit', async () => {
  store.updateFilter(CH, 'links', {
    enabled: false, blockedDomains: ['scam.xyz'], blockedAction: 'timeout', blockedTimeout: 3600, exempt: ['vip'],
  });
  const { done, actions } = fakeActions();
  const moderation = createModeration(actions, () => 1000);
  permit(CH, 'viewer', 0);

  assert.equal(await moderation.check(message('free nitro at gift.scam.xyz/x', { badges: [{ set_id: 'vip' }] })), true);
  assert.deepEqual(done, ['delete m1', 'timeout 77 3600 (Blocked site gift.scam.xyz (KjeldBot))',
    'say viewer, that site is not allowed here.']);
  assert.equal(moderation.recentActions(CH)[0].type, 'links');
  assert.equal(moderation.recentActions(CH)[0].action, 'timeout of 3600 s');

  // Other links: the Links filter is off, so nothing happens. Moderators: never checked.
  assert.equal(await moderation.check(message('see youtube.com')), false);
  assert.equal(await moderation.check(message('scam.xyz', { badges: [{ set_id: 'moderator' }] })), false);

  // Ban: a timeout without seconds. Empty message: the bot says nothing.
  store.updateFilter(CH, 'links', { blockedAction: 'ban', blockedMessage: '' });
  done.length = 0;
  await moderation.check(message('scam.xyz'));
  assert.deepEqual(done, ['delete m1', 'timeout 77 null (Blocked site scam.xyz (KjeldBot))']);
  assert.equal(moderation.recentActions(CH)[0].action, 'banned');
  store.updateFilter(CH, 'links', {
    blockedDomains: [], blockedAction: 'timeout', blockedMessage: '{user}, that site is not allowed here.', exempt: [],
  });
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
