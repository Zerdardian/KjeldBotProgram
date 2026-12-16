// The bot against a fake Twitch: a fake API (fetch) and a fake EventSub WebSocket.
require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const { saveToken } = require('../src/bot/tokenStore');

// ---------- Fake Twitch ----------
const apiCalls = [];
global.fetch = async (url, options = {}) => {
  url = String(url);
  const body = options.body ? JSON.parse(options.body) : null;
  apiCalls.push({ url, method: options.method, body });
  if (url.includes('/eventsub/subscriptions') && options.method === 'POST') {
    const channel = body.condition.broadcaster_user_id;
    if (channel === '300') return new Response('{"message":"banned"}', { status: 403 });
    return Response.json({ data: [{ id: `sub-${channel}` }] }, { status: 202 });
  }
  if (url.includes('/eventsub/subscriptions')) return new Response(null, { status: 204 });
  if (url.includes('/chat/messages')) return Response.json({ data: [{ is_sent: true }] });
  return new Response('unexpected', { status: 500 });
};

const sockets = [];
global.WebSocket = class FakeWebSocket {
  constructor(url) { this.url = url; sockets.push(this); }
  close() {
    if (this.closed) return;
    this.closed = true;
    setTimeout(() => this.onclose && this.onclose(), 0);
  }
  // Pretend Twitch sends a message on this socket.
  receive(type, payload, subscriptionType) {
    this.onmessage({ data: JSON.stringify({ metadata: { message_type: type, subscription_type: subscriptionType }, payload }) });
  }
};

const tick = () => new Promise((resolve) => setTimeout(resolve, 20));
const lastSocket = () => sockets.at(-1);
const welcome = (id) => ({ session: { id, keepalive_timeout_seconds: 10 } });
const chatEvent = (channelId, user, userId, text) => ({ event: {
  broadcaster_user_id: channelId, broadcaster_user_login: `ch${channelId}`, broadcaster_user_name: `Ch${channelId}`,
  message_id: String(Math.random()), chatter_user_name: user, chatter_user_login: user.toLowerCase(),
  chatter_user_id: userId, badges: [], message: { text },
} });
const sentMessages = () => apiCalls.filter((c) => c.url.includes('/chat/messages')).map((c) => `${c.body.broadcaster_id}: ${c.body.message}`);

const A = { id: '100', login: 'streamer_a', displayName: 'StreamerA' };
const B = { id: '200', login: 'streamer_b', displayName: 'StreamerB' };
const C = { id: '300', login: 'streamer_c', displayName: 'StreamerC' };

// One test with steps: the bot keeps its state between them.
test('the bot joins channels, reads chat, answers and leaves', async (t) => {
  saveToken({ accessToken: 'access', refreshToken: 'refresh', botId: '7', botLogin: 'kjeldbot' });
  const bot = require('../src/bot/bot');
  const status = (channelId) => bot.getStatus({ channelId, isAdmin: true });

  await t.test('without channels it waits as idle, without connecting', async () => {
    await bot.start();
    assert.equal(status().status, 'idle');
    assert.equal(sockets.length, 0);
  });

  await t.test('the first channel makes it connect and subscribe', async () => {
    await bot.joinChannel(A);
    lastSocket().receive('session_welcome', welcome('S1'));
    await tick();
    assert.equal(status().status, 'connected');
    assert.equal(status(A.id).myChannel.joined, true);
  });

  await t.test('more channels join right away; a failing one only affects itself', async () => {
    await bot.joinChannel(B);
    await bot.joinChannel(C);
    assert.equal(status(B.id).myChannel.joined, true);
    assert.equal(status(C.id).myChannel.joined, false);
    assert.match(status(C.id).myChannel.error, /403/);
    assert.equal(status().status, 'connected');
  });

  await t.test('chat is kept per channel, and !ping is answered in the right channel', async () => {
    lastSocket().receive('notification', chatEvent('100', 'Viewer', '9', 'hi A'), 'channel.chat.message');
    lastSocket().receive('notification', chatEvent('100', 'Viewer', '9', '!ping'), 'channel.chat.message');
    lastSocket().receive('notification', chatEvent('200', 'Viewer', '9', 'hi B'), 'channel.chat.message');
    await tick();
    assert.deepEqual(status(A.id).myChannel.messages.map((m) => m.text), ['hi A', '!ping']);
    assert.deepEqual(status(B.id).myChannel.messages.map((m) => m.text), ['hi B']);
    assert.deepEqual(sentMessages(), ['100: Pong!']);
  });

  await t.test('the bot ignores its own messages', async () => {
    lastSocket().receive('notification', chatEvent('100', 'kjeldbot', '7', '!ping'), 'channel.chat.message');
    await tick();
    assert.deepEqual(sentMessages(), ['100: Pong!']);
  });

  await t.test('say() only works in channels the bot is in', async () => {
    await bot.say(B.id, 'Hello B');
    assert.deepEqual(sentMessages().at(-1), '200: Hello B');
    await assert.rejects(bot.say(C.id, 'x'), /not in this channel/);
  });

  await t.test('users only see their own channel; admins see all', () => {
    const normal = bot.getStatus({ channelId: A.id, isAdmin: false });
    assert.equal('channels' in normal, false);
    assert.equal(bot.getStatus({ channelId: '999' }).myChannel, null);
    assert.equal(status().channels.length, 3);
  });

  await t.test('when everyone removes the bot, it goes back to idle', async () => {
    await bot.leaveChannel(A.id);
    await bot.leaveChannel(B.id);
    await bot.leaveChannel(C.id);
    await tick();
    assert.equal(status().status, 'idle');
  });

  await t.test('stop turns it off', async () => {
    bot.stop();
    await tick();
    assert.equal(status().status, 'stopped');
    await assert.rejects(bot.say(A.id, 'x'), /not connected/);
  });
});
