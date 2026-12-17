require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const { handleChatMessage, fillVariables } = require('../src/bot/chatCommands');
const store = require('../src/bot/commandStore');
const {
  createStreamInfo, StreamInfoError, formatUptime, formatAge, formatDate,
} = require('../src/bot/streamInfo');

const NOW = Date.parse('2026-12-17T20:00:00Z');

// A fake Twitch: the channel is live since 18:55, plays Minecraft, and viewer 10 follows.
function fakeInfo(overrides = {}) {
  return {
    liveSince: async () => new Date('2026-12-17T18:55:00Z'),
    channel: async () => ({ game: 'Minecraft', title: 'Building a castle!' }),
    user: async (login) => (login.toLowerCase() === 'friend' ? { id: '11', login: 'friend', displayName: 'Friend' } : null),
    followedAt: async (channelId, userId) => ({
      10: new Date('2025-03-03T12:00:00Z'),
      11: new Date('2026-12-01T12:00:00Z'),
    })[userId] || null,
    ...overrides,
  };
}

// Sends one chat message as a viewer (id 10) and returns what the bot answered.
async function chat(text, info = fakeInfo()) {
  const replies = [];
  await handleChatMessage({
    broadcaster_user_id: '100',
    broadcaster_user_login: 'kjeld',
    broadcaster_user_name: 'Kjeld',
    chatter_user_id: '10',
    chatter_user_name: 'Viewer',
    chatter_user_login: 'viewer',
    badges: [],
    message: { text },
  }, async (reply) => { replies.push(reply); }, info);
  return replies;
}

test.beforeEach((t) => t.mock.timers.enable({ apis: ['Date'], now: NOW }));

// ---------- Variables ----------

test('{touser}: the name after the command, without @, or else the user', async (t) => {
  store.addCommand('100', 'hug', '{user} hugs {touser}!', 'x');
  store.updateCommand('100', 'hug', { cooldown: 0 });
  assert.deepEqual(await chat('!hug @Friend'), ['Viewer hugs Friend!']);
  assert.deepEqual(await chat('!hug'), ['Viewer hugs Viewer!']);
});

test('{random}: 1-100, a range, or one of a list', () => {
  for (let i = 0; i < 50; i++) {
    const n = Number(fillVariables('{random}', {}));
    assert.ok(n >= 1 && n <= 100, `${n}`);
    const d = Number(fillVariables('{random:1-6}', {}));
    assert.ok(d >= 1 && d <= 6, `${d}`);
    assert.ok(['heads', 'tails'].includes(fillVariables('{random:heads|tails}', {})));
    assert.equal(fillVariables('{random:5-5}', {}), '5');
  }
  assert.equal(fillVariables('{random:nonsense}', {}), '{random:nonsense}', 'unknown stays as it is');
  assert.equal(fillVariables('{nothing} {RANDOM:3-3}', {}), '{nothing} 3');
});

test('{uptime}, {game}, {title}, {followage} come from Twitch', async () => {
  store.addCommand('100', 'info', '{uptime} | {game} | {title} | {followage}', 'x');
  assert.deepEqual(await chat('!info'), ['1 hour 5 minutes | Minecraft | Building a castle! | 1 year 9 months']);
});

test('Twitch variables: offline, not following, and Twitch failing', async (t) => {
  store.addCommand('100', 'info2', '{uptime} | {followage} | {game}', 'x');
  store.updateCommand('100', 'info2', { cooldown: 0 });
  const offline = fakeInfo({
    liveSince: async () => null,
    followedAt: async () => null,
  });
  assert.deepEqual(await chat('!info2', offline), ['offline | not following | Minecraft']);

  t.mock.method(console, 'error', () => {});
  const broken = fakeInfo({ channel: async () => { throw new Error('down'); } });
  assert.deepEqual(await chat('!info2', broken), ['1 hour 5 minutes | 1 year 9 months | unknown']);
  assert.deepEqual(await chat('!info2', null), ['unknown | unknown | unknown'], 'no Twitch at all');
});

test('Twitch is only asked for variables the text uses', async () => {
  store.addCommand('100', 'plain', 'Hello {user}', 'x');
  let asked = 0;
  const counting = fakeInfo({ channel: async () => { asked += 1; return { game: 'x', title: 'y' }; } });
  await chat('!plain', counting);
  assert.equal(asked, 0);
});

// ---------- Built-in commands ----------

test('!uptime, !game and !title', async (t) => {
  assert.deepEqual(await chat('!uptime'), ['Kjeld has been live for 1 hour 5 minutes.']);
  assert.deepEqual(await chat('!game'), ['Kjeld is playing Minecraft.']);
  assert.deepEqual(await chat('!title'), ['Title: Building a castle!']);
  assert.deepEqual(await chat('!uptime'), [], '5 second cooldown');

  t.mock.timers.tick(5001);
  const offline = fakeInfo({ liveSince: async () => null, channel: async () => ({ game: '', title: '' }) });
  assert.deepEqual(await chat('!uptime', offline), ['Kjeld is offline.']);
  assert.deepEqual(await chat('!game', offline), ['Kjeld has no game set.']);
  assert.deepEqual(await chat('!title', offline), ['Kjeld has no title set.']);
});

test('!followage: yourself, someone else, and mistakes', async (t) => {
  assert.deepEqual(await chat('!followage'), ['Viewer has been following Kjeld for 1 year 9 months (since 3 March 2025).']);
  t.mock.timers.tick(5001);
  assert.deepEqual(await chat('!followage @Friend'), ['Friend has been following Kjeld for 16 days (since 1 December 2026).']);
  t.mock.timers.tick(5001);
  assert.deepEqual(await chat('!followage nobody_here'), ['@Viewer There is no Twitch account called nobody_here.']);
  t.mock.timers.tick(5001);
  assert.deepEqual(await chat('!followage <b>'), ['@Viewer "<b>" is not a Twitch name.']);
  t.mock.timers.tick(5001);
  const notFollowing = fakeInfo({ followedAt: async () => null });
  assert.deepEqual(await chat('!followage', notFollowing), ['Viewer is not following Kjeld.']);
  t.mock.timers.tick(5001);
  const noMod = fakeInfo({ followedAt: async () => { throw new StreamInfoError('I need to be a moderator here.'); } });
  assert.deepEqual(await chat('!followage', noMod), ['@Viewer I need to be a moderator here.']);
  t.mock.timers.tick(5001);
  t.mock.method(console, 'error', () => {});
  const down = fakeInfo({ followedAt: async () => { throw new Error('500'); } });
  assert.match((await chat('!followage', down))[0], /could not ask Twitch/);
});

test('a built-in wins; an older custom command with its name only answers when the built-in is off', async (t) => {
  const builtins = require('../src/bot/builtinCommands');
  t.mock.timers.tick(60000); // Past the cooldown of !game in the tests above.
  assert.throws(() => store.addCommand('100', 'game', 'x', 'x'), /built-in/, 'new ones cannot use the name');
  // Made before !game was built in: put it in the database directly.
  require('../src/db').db.prepare(`INSERT INTO commands (channel_id, name, response, created_by, cooldown_seconds)
    VALUES ('100', 'game', 'We play whatever chat wants!', 'x', 0)`).run();
  assert.deepEqual(await chat('!game'), ['Kjeld is playing Minecraft.']);
  builtins.setBuiltinEnabled('100', 'game', false);
  assert.deepEqual(await chat('!game'), ['We play whatever chat wants!']);
  builtins.setBuiltinEnabled('100', 'game', true);
  store.removeCommand('100', 'game');
});

// ---------- streamInfo: talking to Twitch ----------

// A fake api(method, path): answers from `routes` (path start -> { status, data }).
function fakeApi(routes) {
  const calls = [];
  const api = async (method, path) => {
    calls.push(path);
    const route = Object.entries(routes).find(([start]) => path.startsWith(start));
    const { status = 200, data = [] } = route ? route[1] : { status: 404 };
    return { ok: status < 400, status, json: async () => ({ data }) };
  };
  return { api, calls };
}

test('streamInfo asks the right Twitch endpoints and caches answers for 30 seconds', async (t) => {
  const { api, calls } = fakeApi({
    '/streams': { data: [{ started_at: '2026-12-17T18:55:00Z' }] },
    '/channels/followers': { data: [{ followed_at: '2025-03-03T12:00:00Z' }] },
    '/channels': { data: [{ game_name: 'Minecraft', title: 'Castle' }] },
    '/users': { data: [{ id: '11', login: 'friend', display_name: 'Friend', created_at: '2020-01-02T00:00:00Z' }] },
  });
  const info = createStreamInfo(api);
  assert.deepEqual(await info.liveSince('100'), new Date('2026-12-17T18:55:00Z'));
  assert.deepEqual(await info.channel('100'), { game: 'Minecraft', title: 'Castle' });
  assert.deepEqual(await info.user('Friend'), {
    id: '11', login: 'friend', displayName: 'Friend', createdAt: new Date('2020-01-02T00:00:00Z'),
  });
  assert.deepEqual(await info.followedAt('100', '11'), new Date('2025-03-03T12:00:00Z'));
  assert.deepEqual(calls, [
    '/streams?user_id=100',
    '/channels?broadcaster_id=100',
    '/users?login=Friend',
    '/channels/followers?broadcaster_id=100&user_id=11',
  ]);

  await info.liveSince('100');
  assert.equal(calls.length, 4, 'cached');
  t.mock.timers.tick(30001);
  await info.liveSince('100');
  assert.equal(calls.length, 5, 'asked again after 30 seconds');
});

test('streamInfo: offline, unknown user, and no permission for followers', async () => {
  const { api } = fakeApi({ '/streams': {}, '/users': {}, '/channels/followers': { status: 403 } });
  const info = createStreamInfo(api);
  assert.equal(await info.liveSince('100'), null);
  assert.equal(await info.user('nobody'), null);
  await assert.rejects(info.followedAt('100', '10'), StreamInfoError);
});

// ---------- Times as text ----------

test('formatUptime, formatAge and formatDate', () => {
  const at = (iso) => new Date(iso);
  assert.equal(formatUptime(at('2026-12-17T19:59:30Z'), at('2026-12-17T20:00:00Z')), 'less than a minute');
  assert.equal(formatUptime(at('2026-12-17T19:59:00Z'), at('2026-12-17T20:00:00Z')), '1 minute');
  assert.equal(formatUptime(at('2026-12-17T18:00:00Z'), at('2026-12-17T20:00:00Z')), '2 hours');
  assert.equal(formatUptime(at('2026-12-17T17:55:00Z'), at('2026-12-17T20:00:00Z')), '2 hours 5 minutes');

  assert.equal(formatAge(at('2026-12-17T08:00:00Z'), at('2026-12-17T20:00:00Z')), 'less than a day');
  assert.equal(formatAge(at('2026-12-16T00:00:00Z'), at('2026-12-17T20:00:00Z')), '1 day');
  assert.equal(formatAge(at('2025-12-17T00:00:00Z'), at('2026-12-17T20:00:00Z')), '1 year');
  assert.equal(formatAge(at('2024-01-31T00:00:00Z'), at('2026-03-01T00:00:00Z')), '2 years 1 month');
  assert.equal(formatAge(at('2026-11-20T00:00:00Z'), at('2026-12-17T00:00:00Z')), '27 days');

  assert.equal(formatDate(at('2025-03-03T23:30:00Z')), '3 March 2025');
});
