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
