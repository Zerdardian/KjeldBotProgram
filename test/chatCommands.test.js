require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const { handleChatMessage } = require('../src/bot/chatCommands');

const BADGES = {
  streamer: [{ set_id: 'broadcaster' }],
  mod: [{ set_id: 'moderator' }],
  vip: [{ set_id: 'vip' }],
  viewer: [],
};

// Sends one chat message from `who` and returns what the bot answered ([] if nothing).
async function chat(who, text, channelId = '100') {
  const replies = [];
  await handleChatMessage({
    broadcaster_user_id: channelId,
    broadcaster_user_login: channelId === '100' ? 'streamer_a' : 'streamer_b',
    broadcaster_user_name: channelId === '100' ? 'StreamerA' : 'StreamerB',
    chatter_user_name: who === 'streamer' ? 'StreamerA' : `The${who}`,
    chatter_user_login: who,
    badges: BADGES[who],
    message: { text },
  }, async (reply) => { replies.push(reply); });
  return replies;
}

test('the broadcaster and mods manage commands; viewers and VIPs are ignored', async () => {
  assert.deepEqual(await chat('mod', '!command add discord Join {channel}, {user}! ({count})'), ['@Themod Command !discord added.']);
  assert.deepEqual(await chat('streamer', '!command add lurk {user} lurks'), ['@StreamerA Command !lurk added.']);
  assert.deepEqual(await chat('viewer', '!command add hack lol'), []);
  assert.deepEqual(await chat('vip', '!command remove discord'), []);
});

test('mistakes get a clear answer', async () => {
  assert.match((await chat('mod', '!command add discord again'))[0], /already exists/);
  assert.match((await chat('mod', '!command add ping x'))[0], /built-in/);
  assert.match((await chat('mod', '!command edit nothere x'))[0], /does not exist/);
  assert.match((await chat('mod', '!command explode discord'))[0], /Usage/);
  assert.match((await chat('mod', '!command'))[0], /Usage/);
});

test('anyone can use a command; variables are filled in; 5 second cooldown', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  assert.deepEqual(await chat('viewer', '!discord'), ['Join StreamerA, Theviewer! (1)']);
  assert.deepEqual(await chat('viewer', '!DISCORD'), [], 'on cooldown');
  t.mock.timers.tick(5001);
  assert.deepEqual(await chat('vip', '!discord extra words'), ['Join StreamerA, Thevip! (2)']);
});

test('unknown commands, normal messages and other channels get no answer', async () => {
  assert.deepEqual(await chat('viewer', '!unknown'), []);
  assert.deepEqual(await chat('viewer', 'I like !lurk'), []);
  assert.deepEqual(await chat('viewer', '!lurk', '200'), []);
});

test('disabled commands stay quiet until enabled again', async () => {
  await chat('mod', '!command disable lurk');
  assert.deepEqual(await chat('viewer', '!lurk'), []);
  await chat('mod', '!command enable lurk');
  assert.deepEqual(await chat('viewer', '!lurk'), ['Theviewer lurks']);
});

test('!ping answers Pong!', async () => {
  assert.deepEqual(await chat('viewer', '!ping'), ['Pong!']);
});

test('!commands links to the channel commands page on PUBLIC_URL', async () => {
  assert.deepEqual(
    await chat('viewer', '!commands'),
    ['@Theviewer Commands for this channel: https://bot.example.com/streamer_a/commands'],
  );
});

// ---------- Command settings: who can use it, cooldown, keywords, regulars ----------
const store = require('../src/bot/commandStore');
const regulars = require('../src/bot/regularStore');
BADGES.sub = [{ set_id: 'subscriber' }];
BADGES.regular_joe = [];

test('who can use it: groups, regulars, and the streamer always', async () => {
  store.addCommand('100', 'modsonly', 'Secret for mods', 'x');
  store.updateCommand('100', 'modsonly', { allowed: ['moderator', 'regular'], cooldown: 0 });
  assert.deepEqual(await chat('viewer', '!modsonly'), []);
  assert.deepEqual(await chat('vip', '!modsonly'), []);
  assert.deepEqual(await chat('mod', '!modsonly'), ['Secret for mods']);
  assert.deepEqual(await chat('streamer', '!modsonly'), ['Secret for mods']);
  assert.deepEqual(await chat('regular_joe', '!modsonly'), [], 'not a regular yet');
  regulars.addRegular('100', 'Regular_Joe', 'x');
  assert.deepEqual(await chat('regular_joe', '!modsonly'), ['Secret for mods']);

  store.updateCommand('100', 'modsonly', { allowed: ['subscriber'] });
  assert.deepEqual(await chat('sub', '!modsonly'), ['Secret for mods']);
  assert.deepEqual(await chat('mod', '!modsonly'), [], 'mods are not in the list anymore');

  store.updateCommand('100', 'modsonly', { allowed: [] });
  assert.deepEqual(await chat('mod', '!modsonly'), []);
  assert.deepEqual(await chat('streamer', '!modsonly'), ['Secret for mods']);
});

test('each command has its own cooldown; 0 means none', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 5_000_000 });
  store.addCommand('100', 'slow', 'Slow', 'x');
  store.updateCommand('100', 'slow', { cooldown: 30 });
  assert.deepEqual(await chat('viewer', '!slow'), ['Slow']);
  t.mock.timers.tick(29_000);
  assert.deepEqual(await chat('viewer', '!slow'), []);
  t.mock.timers.tick(1_001);
  assert.deepEqual(await chat('viewer', '!slow'), ['Slow']);

  store.addCommand('100', 'fast', 'Fast', 'x');
  store.updateCommand('100', 'fast', { cooldown: 0 });
  assert.deepEqual([...await chat('viewer', '!fast'), ...await chat('viewer', '!fast')], ['Fast', 'Fast']);
});

test('keywords trigger a command without "!", as whole words', async () => {
  store.addCommand('100', 'socials', 'Find me everywhere, {user}', 'x');
  store.updateCommand('100', 'socials', { keywords: ['Twitter', 'social media'], cooldown: 0 });
  assert.deepEqual(await chat('viewer', 'what is your twitter?'), ['Find me everywhere, Theviewer']);
  assert.deepEqual(await chat('viewer', 'Are you on   SOCIAL media'), ['Find me everywhere, Theviewer']);
  assert.deepEqual(await chat('viewer', 'twittering away'), [], 'not a whole word');
  assert.deepEqual(await chat('viewer', 'hello there'), []);

  store.updateCommand('100', 'socials', { allowed: ['moderator'] });
  assert.deepEqual(await chat('viewer', 'twitter?'), [], 'keywords follow "who can use it"');
  store.setEnabled('100', 'socials', false);
  assert.deepEqual(await chat('mod', 'twitter?'), [], 'off is off');
});

test('!regular add|remove: broadcaster and mods only', async () => {
  assert.deepEqual(await chat('viewer', '!regular add someone'), []);
  assert.deepEqual(await chat('mod', '!regular add @Some_Viewer'), ['@Themod some_viewer is now a regular.']);
  assert.match((await chat('mod', '!regular add some_viewer'))[0], /already a regular/);
  assert.deepEqual(await chat('streamer', '!regular remove some_viewer'), ['@StreamerA some_viewer is no longer a regular.']);
  assert.match((await chat('mod', '!regular remove some_viewer'))[0], /not a regular/);
  assert.match((await chat('mod', '!regular'))[0], /Usage/);
});

// ---------- Built-in commands that ask Twitch (fake Twitch API) ----------
const builtinStore = require('../src/bot/builtinCommands');
const { formatDuration } = require('../src/bot/chatCommands');
let live = true;
global.fetch = async (url) => {
  url = String(url);
  if (url.startsWith('https://id.twitch.tv/oauth2/token')) return Response.json({ access_token: 'app', expires_in: 3600 });
  if (url.includes('/streams?user_id=100')) {
    return Response.json({ data: live ? [{ started_at: new Date(Date.now() - 135 * 60000).toISOString() }] : [] });
  }
  if (url.includes('/channels?broadcaster_id=100')) return Response.json({ data: [{ game_name: 'Just Chatting', title: 'Building a bot!' }] });
  if (url.includes('/users?login=other_streamer')) return Response.json({ data: [{ id: '500', login: 'other_streamer', display_name: 'Other_Streamer' }] });
  if (url.includes('/channels?broadcaster_id=500')) return Response.json({ data: [{ game_name: 'Minecraft', title: 'x' }] });
  if (url.includes('/users?login=')) return Response.json({ data: [] });
  return new Response('unexpected', { status: 500 });
};

test('formatDuration', () => {
  assert.equal(formatDuration(30_000), 'less than a minute');
  assert.equal(formatDuration(135 * 60000), '2h 15m');
  assert.equal(formatDuration((26 * 60 + 5) * 60000), '1d 2h 5m');
});

test('!uptime, !game and !title ask Twitch', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 9_000_000_000 });
  assert.deepEqual(await chat('viewer', '!uptime'), ['StreamerA has been live for 2h 15m.']);
  assert.deepEqual(await chat('viewer', '!game'), ['StreamerA is playing Just Chatting.']);
  assert.deepEqual(await chat('viewer', '!title'), ['Title: Building a bot!']);
  assert.deepEqual(await chat('viewer', '!uptime'), [], 'cooldown');
  t.mock.timers.tick(5001);
  live = false;
  assert.deepEqual(await chat('viewer', '!uptime'), ['StreamerA is offline.']);
});

test('!so: moderators only, with the other streamer\'s last category', async () => {
  assert.deepEqual(await chat('viewer', '!so other_streamer'), []);
  assert.deepEqual(await chat('mod', '!so @Other_Streamer'),
    ['Go check out Other_Streamer at twitch.tv/other_streamer! They were last playing Minecraft.']);
});

test('!so with a missing or unknown name', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 10_000_000 });
  assert.deepEqual(await chat('mod', '!so'), ['@Themod Usage: !so <name>']);
  t.mock.timers.tick(5001);
  assert.deepEqual(await chat('mod', '!so nobody_here'), ['@Themod I cannot find a Twitch account called nobody_here.']);
});

test('a built-in that is off stays quiet; an old custom command with its name takes over', async () => {
  builtinStore.setBuiltinEnabled('100', 'ping', false);
  assert.deepEqual(await chat('viewer', '!ping'), []);
  assert.deepEqual(await chat('viewer', '!ping', '200'), ['Pong!'], 'other channels keep it');

  // Made before !ping was built in: adding it now is refused, so put it in the database directly.
  require('../src/db').db.prepare("INSERT INTO commands (channel_id, name, response, created_by, cooldown_seconds) VALUES ('100', 'ping', 'My own pong', 'x', 0)").run();
  assert.deepEqual(await chat('viewer', '!ping'), ['My own pong']);
  builtinStore.setBuiltinEnabled('100', 'ping', true);
  assert.deepEqual(await chat('viewer', '!ping'), ['Pong!']);

  builtinStore.setBuiltinEnabled('100', 'command', false);
  assert.deepEqual(await chat('mod', '!command add x y'), [], 'managing from chat can be turned off too');
  builtinStore.setBuiltinEnabled('100', 'command', true);
});

test('new custom commands cannot use built-in names', () => {
  for (const name of ['uptime', 'game', 'title', 'so']) {
    assert.throws(() => store.addCommand('100', name, 'x', 'x'), /built-in/);
  }
  assert.throws(() => builtinStore.setBuiltinEnabled('100', 'nope', false), /not a built-in/);
});

test('built-in settings: who, cooldown and keywords work like custom commands', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 20_000_000 });
  live = true;
  builtinStore.updateBuiltin('100', 'game', { allowed: ['vip'], cooldown: 0, keywords: ['what game'] });
  assert.deepEqual(await chat('viewer', '!game'), []);
  assert.deepEqual(await chat('vip', '!game'), ['StreamerA is playing Just Chatting.']);
  assert.deepEqual(await chat('vip', '!game'), ['StreamerA is playing Just Chatting.'], 'cooldown 0');
  assert.deepEqual(await chat('vip', 'what game is this?'), ['StreamerA is playing Just Chatting.'], 'keyword');
  assert.deepEqual(await chat('viewer', 'what game is this?'), [], 'keyword follows who');
  assert.equal(builtinStore.getBuiltinSettings('100', 'game').useCount, 4); // 1 in an earlier test + 3 here.

  builtinStore.updateBuiltin('100', 'so', { allowed: ['everyone'] });
  assert.match((await chat('viewer', '!so other_streamer'))[0], /Go check out Other_Streamer/);
});

test('built-ins cannot be added, edited or removed with !command', async () => {
  for (const action of ['add uptime x', 'edit uptime x', 'remove uptime', 'disable so']) {
    assert.match((await chat('mod', `!command ${action}`))[0], /built-in command: change its settings on the commands page/);
  }
});
