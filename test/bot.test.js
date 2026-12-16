// The bot against a fake Twitch: a fake API (fetch) and a fake EventSub WebSocket.
require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const { saveToken } = require('../src/bot/tokenStore');

// ---------- Fake Twitch ----------
// Channel 200 (StreamerB) did not make the bot a moderator: chatting there with the
// app token ("as chat bot") is refused, the bot's own token works.
const apiCalls = [];
global.fetch = async (url, options = {}) => {
  url = String(url);
  if (url.startsWith('https://id.twitch.tv/oauth2/token')) {
    return Response.json({ access_token: 'app-token', expires_in: 3600 });
  }
  const body = typeof options.body === 'string' ? JSON.parse(options.body) : null;
  const token = options.headers?.Authorization === 'Bearer app-token' ? 'app' : 'bot';
  const call = { url, method: options.method, body, token, refused: false };
  apiCalls.push(call);
  if (url.includes('/eventsub/subscriptions') && options.method === 'POST') {
    const channel = body.condition.broadcaster_user_id;
    if (channel === '300') return new Response('{"message":"banned"}', { status: 403 });
    return Response.json({ data: [{ id: `sub-${channel}` }] }, { status: 202 });
  }
  if (url.includes('/eventsub/subscriptions')) return new Response(null, { status: 204 });
  if (url.includes('/chat/messages')) {
    if (token === 'app' && body.broadcaster_id === '200') {
      call.refused = true;
      return new Response('{"message":"not a moderator"}', { status: 403 });
    }
    return Response.json({ data: [{ is_sent: true }] });
  }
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
// sourceId: Shared Chat, the channel the message was typed in (if not channelId itself).
const chatEvent = (channelId, user, userId, text, sourceId = null) => ({ event: {
  broadcaster_user_id: channelId, broadcaster_user_login: `ch${channelId}`, broadcaster_user_name: `Ch${channelId}`,
  message_id: String(Math.random()), chatter_user_name: user, chatter_user_login: user.toLowerCase(),
  chatter_user_id: userId, badges: [], message: { text },
  source_broadcaster_user_id: sourceId, source_broadcaster_user_login: sourceId && `ch${sourceId}`,
} });
const chatCalls = () => apiCalls.filter((c) => c.url.includes('/chat/messages') && !c.refused);
const sentMessages = () => chatCalls().map((c) => `${c.body.broadcaster_id}: ${c.body.message}`);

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

  await t.test('replies go out as chat bot, for the own chat only (Shared Chat)', () => {
    const pong = chatCalls().at(-1);
    assert.equal(pong.token, 'app');
    assert.equal(pong.body.for_source_only, true);
    assert.equal(status(A.id).myChannel.sharedChatOwnOnly, true);
    assert.equal(status(A.id).myChannel.sharedChatWarning, null);
  });

  await t.test('say() only works in channels the bot is in', async () => {
    await bot.say(B.id, 'Hello B');
    assert.deepEqual(sentMessages().at(-1), '200: Hello B');
    await assert.rejects(bot.say(C.id, 'x'), /not in this channel/);
  });

  await t.test('refused as chat bot: it still sends the normal way, and warns the streamer', async () => {
    const helloB = chatCalls().at(-1); // "Hello B" from the step above, in channel 200.
    assert.equal(helloB.token, 'bot');
    assert.equal('for_source_only' in helloB.body, false); // Not allowed with the bot's own token.
    assert.match(status(B.id).myChannel.sharedChatWarning, /moderator/);

    // It does not ask again for every message, only after a while.
    const before = apiCalls.length;
    await bot.say(B.id, 'Again');
    assert.equal(apiCalls.length - before, 1);
    assert.equal(chatCalls().at(-1).token, 'bot');
  });

  await t.test('commands typed in a partner\'s chat are ignored, unless the setting is off', async () => {
    const before = sentMessages().length;
    lastSocket().receive('notification', chatEvent('100', 'Viewer', '9', '!ping', '555'), 'channel.chat.message');
    await tick();
    assert.equal(sentMessages().length, before); // No answer.
    assert.equal(status(A.id).myChannel.messages.at(-1).from, 'ch555'); // But it is in the recent chat.

    bot.setSharedChatOwnOnly(A.id, false);
    lastSocket().receive('notification', chatEvent('100', 'Viewer', '9', '!ping', '555'), 'channel.chat.message');
    await tick();
    assert.deepEqual(sentMessages().at(-1), '100: Pong!');
    assert.equal(chatCalls().at(-1).token, 'bot'); // Every channel: the bot's own token.
    assert.equal(status(A.id).myChannel.sharedChatOwnOnly, false);
  });

  await t.test('turning the setting back on clears the warning and tries as chat bot again', async () => {
    bot.setSharedChatOwnOnly(B.id, false);
    bot.setSharedChatOwnOnly(B.id, true);
    assert.equal(status(B.id).myChannel.sharedChatWarning, null);
    const before = apiCalls.length;
    await bot.say(B.id, 'Once more');
    assert.equal(apiCalls.length - before, 2); // Refused as chat bot, then the normal way.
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
