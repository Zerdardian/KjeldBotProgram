const { startApp } = require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const store = require('../src/bot/commandStore');
const channelStore = require('../src/bot/channelStore');
const { createTimers } = require('../src/bot/timers');
const { timerText } = require('../src/bot/chatCommands');
const { apiRouter } = require('../src/api');

const channel = { id: '2', login: 'normal_user', displayName: 'Normal_User' };
const MINUTE = 60 * 1000;

test.before(() => channelStore.addChannel(channel));

// Starts every test with no commands.
test.beforeEach(() => {
  for (const command of store.listCommands(channel.id)) store.removeCommand(channel.id, command.name);
});

// A timer engine with a fake clock and a fake chat. live: whether the stream is live.
function fakeTimers({ live = true } = {}) {
  const clock = { now: 1_000_000 };
  const posted = [];
  const timers = createTimers({
    post: (ch, command) => posted.push(command.name),
    isLive: () => live,
    now: () => clock.now,
  });
  const chat = (count) => { for (let i = 0; i < count; i += 1) timers.countMessage(channel.id); };
  const after = async (minutes) => { clock.now += minutes * MINUTE; await timers.tick([channel]); };
  return { timers, posted, chat, after };
}

function addTimer(name, timer) {
  store.addCommand(channel.id, name, `Text of ${name}`, 'normal_user');
  return store.updateCommand(channel.id, name, { timer });
}

// ---------- The store ----------

test('store: a new command has no timer; a timer can be set and turned off', () => {
  const added = store.addCommand(channel.id, 'discord', 'Join!', 'normal_user');
  assert.deepEqual(added.timer, { minutes: 0, messages: 5, liveOnly: true });

  const on = store.updateCommand(channel.id, 'discord', { timer: { minutes: 15, messages: 10, liveOnly: false } });
  assert.deepEqual(on.timer, { minutes: 15, messages: 10, liveOnly: false });
  assert.deepEqual(store.listTimers(channel.id).map((c) => c.name), ['discord']);

  // Only the parts sent change.
  const off = store.updateCommand(channel.id, 'discord', { timer: { minutes: 0 } });
  assert.deepEqual(off.timer, { minutes: 0, messages: 10, liveOnly: false });
  assert.deepEqual(store.listTimers(channel.id), []);
});

test('store: a disabled command has no running timer', () => {
  addTimer('discord', { minutes: 10 });
  store.setEnabled(channel.id, 'discord', false);
  assert.deepEqual(store.listTimers(channel.id), []);
});

test('store: wrong timer values are refused', () => {
  store.addCommand(channel.id, 'discord', 'Join!', 'normal_user');
  for (const timer of [{ minutes: 1441 }, { minutes: -1 }, { minutes: 1.5 }, { messages: -1 }, { messages: 1001 }, 'often', [1]]) {
    assert.throws(() => store.updateCommand(channel.id, 'discord', { timer }), store.CommandError, JSON.stringify(timer));
  }
  assert.equal(store.getCommand(channel.id, 'discord').timer.minutes, 0, 'nothing changed');
});

// ---------- Posting ----------

test('timer: waits for both the minutes and the chat messages', async () => {
  addTimer('discord', { minutes: 10, messages: 3 });
  const { posted, chat, after } = fakeTimers();

  await after(0); // First check: the timer starts now.
  chat(5);
  await after(9);
  assert.deepEqual(posted, [], 'not 10 minutes yet');
  await after(1);
  assert.deepEqual(posted, ['discord']);

  // 10 more minutes, but a quiet chat: nothing.
  chat(2);
  await after(30);
  assert.deepEqual(posted, ['discord']);
  chat(1); // The third message: now it posts at the next check.
  await after(0.5);
  assert.deepEqual(posted, ['discord', 'discord']);
});

test('timer: 0 messages also posts in a quiet chat', async () => {
  addTimer('discord', { minutes: 5, messages: 0 });
  const { posted, after } = fakeTimers();
  await after(0);
  await after(5);
  await after(5);
  assert.deepEqual(posted, ['discord', 'discord']);
});

test('timer: live only waits until the stream is live', async () => {
  addTimer('offline_ok', { minutes: 5, messages: 0, liveOnly: false });
  addTimer('live_only', { minutes: 5, messages: 0, liveOnly: true });
  const { posted, after } = fakeTimers({ live: false });
  await after(0);
  await after(5);
  await after(0.5);
  assert.deepEqual(posted, ['offline_ok']);
});

test('timer: at most one post per check, the longest waiting first', async () => {
  addTimer('aaa', { minutes: 5, messages: 0 });
  addTimer('bbb', { minutes: 5, messages: 0 });
  const { posted, after } = fakeTimers();
  await after(0);
  await after(5);
  assert.deepEqual(posted, ['aaa']);
  await after(0.5);
  assert.deepEqual(posted, ['aaa', 'bbb']);
});

test('timer: a sending error is logged and the timer waits its full time again', async () => {
  addTimer('discord', { minutes: 5, messages: 0 });
  let tries = 0;
  const clock = { now: 0 };
  const timers = createTimers({
    post: () => { tries += 1; throw new Error('not connected'); },
    isLive: () => true,
    now: () => clock.now,
  });
  const errors = console.error;
  console.error = () => {};
  try {
    await timers.tick([channel]);
    clock.now += 5 * MINUTE;
    await timers.tick([channel]);
    clock.now += 1 * MINUTE;
    await timers.tick([channel]);
  } finally {
    console.error = errors;
  }
  assert.equal(tries, 1);
});

test('timerText: fills in the variables, with the streamer as {user}', async () => {
  store.addCommand(channel.id, 'hi', 'Hi from {channel}, {user}! Used {count} times. {uptime}', 'normal_user');
  const text = await timerText(channel, store.getCommand(channel.id, 'hi'));
  assert.equal(text, 'Hi from Normal_User, Normal_User! Used 0 times. unknown');
});

// ---------- The API ----------

test('api: the timer is saved through PUT /api/commands/:name', async () => {
  store.addCommand(channel.id, 'discord', 'Join!', 'normal_user');
  const app = await startApp((a) => a.use('/api', apiRouter));
  try {
    const ok = await app.request('/api/commands/discord', {
      as: 'normal', method: 'PUT', body: { timer: { minutes: 20, messages: 8, liveOnly: false } },
    });
    assert.equal(ok.status, 200);
    assert.deepEqual((await ok.json()).command.timer, { minutes: 20, messages: 8, liveOnly: false });

    const bad = await app.request('/api/commands/discord', { as: 'normal', method: 'PUT', body: { timer: { minutes: 9999 } } });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /minutes/);
  } finally {
    await app.close();
  }
});
