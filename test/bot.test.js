// The bot against a fake Twitch: a fake API (fetch) and a fake EventSub WebSocket.
require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const { saveToken } = require('../src/bot/tokenStore');

// ---------- Fake Twitch ----------
// Channel 200 (StreamerB) did not make the bot a moderator: chatting there with the
// app token ("as chat bot") is refused, the bot's own token works, and follows are
// refused (they need the bot to be a moderator).
const apiCalls = [];
const discordPosts = [];
global.fetch = async (url, options = {}) => {
  url = String(url);
  if (url.startsWith('https://discord.com/api/webhooks/')) {
    discordPosts.push(JSON.parse(options.body));
    return new Response(null, { status: 204 });
  }
  if (url.startsWith('https://id.twitch.tv/oauth2/token')) {
    return Response.json({ access_token: 'app-token', expires_in: 3600 });
  }
  const body = typeof options.body === 'string' ? JSON.parse(options.body) : null;
  const tokens = { 'Bearer app-token': 'app', 'Bearer streamer-b': 'streamer' };
  const token = tokens[options.headers?.Authorization] || 'bot';
  const call = { url, method: options.method, body, token, refused: false };
  apiCalls.push(call);
  if (url.includes('/eventsub/subscriptions') && options.method === 'POST') {
    const channel = body.condition.broadcaster_user_id;
    if (channel === '300') return new Response('{"message":"banned"}', { status: 403 });
    if (channel === '200' && body.type === 'channel.follow') return new Response('{"message":"not a moderator"}', { status: 403 });
    return Response.json({ data: [{ id: `sub-${channel}-${body.type}` }] }, { status: 202 });
  }
  if (url.includes('/eventsub/subscriptions')) return new Response(null, { status: 204 });
  // Moderating: the bot is a moderator in 100, not in 200 (there only the streamer's login works).
  if (url.includes('/moderation/')) {
    if (token === 'bot' && url.includes('broadcaster_id=200')) return new Response('{"message":"not a moderator"}', { status: 403 });
    return url.includes('/moderation/chat') ? new Response(null, { status: 204 }) : Response.json({ data: [{}] });
  }
  if (url.includes('/channels?broadcaster_id=')) {
    return Response.json({ data: [{ game_name: 'Chess', title: 'Big tournament' }] });
  }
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

  await t.test('every channel also gets its events; a refused one is only a warning', () => {
    const subscribed = (channelId) => apiCalls
      .filter((c) => c.method === 'POST' && c.url.includes('/eventsub/subscriptions') && c.body.condition.broadcaster_user_id === channelId)
      .map((c) => c.body.type);
    assert.deepEqual(subscribed(A.id), ['channel.chat.message', 'channel.chat.notification', 'channel.follow', 'stream.online']);
    const follow = apiCalls.find((c) => c.body?.type === 'channel.follow');
    assert.deepEqual(follow.body.condition, { broadcaster_user_id: A.id, moderator_user_id: '7' });
    assert.equal(follow.body.version, '2');
    assert.equal(status(A.id).myChannel.eventWarning, null);
    assert.equal(status(B.id).myChannel.joined, true);
    assert.match(status(B.id).myChannel.eventWarning, /follows.*moderator/);
  });

  await t.test('subs, raids, follows and bits get a thank-you in chat', async () => {
    const eventStore = require('../src/bot/eventStore');
    eventStore.updateSetting(A.id, 'follow', { enabled: true });
    const base = { broadcaster_user_id: A.id, broadcaster_user_login: A.login, broadcaster_user_name: A.displayName };
    const notice = (fields) => ({ event: {
      ...base, chatter_user_id: '9', chatter_user_login: 'viewer', chatter_user_name: 'Viewer',
      chatter_is_anonymous: false, message: { text: '' }, source_broadcaster_user_id: null, ...fields,
    } });
    const socket = lastSocket();
    socket.receive('notification', notice({ notice_type: 'sub', sub: { sub_tier: '1000', is_prime: false } }), 'channel.chat.notification');
    socket.receive('notification', notice({ notice_type: 'raid', raid: { user_name: 'Raider', user_login: 'raider', viewer_count: 12 } }), 'channel.chat.notification');
    socket.receive('notification', { event: { ...base, user_name: 'Follower', user_login: 'follower' } }, 'channel.follow');
    socket.receive('notification', { event: { ...chatEvent('100', 'Cheerer', '9', 'Cheer100 gg').event, cheer: { bits: 100 } } }, 'channel.chat.message');
    // In Shared Chat, a partner's sub comes as shared_chat_sub: not ours.
    socket.receive('notification', notice({ notice_type: 'shared_chat_sub', source_broadcaster_user_id: '555' }), 'channel.chat.notification');
    await tick();
    assert.deepEqual(sentMessages().slice(-4), [
      '100: Thank you for subscribing, Viewer! (Tier 1)',
      '100: Raider is raiding with 12 viewers! Welcome, raiders!',
      '100: Thanks for the follow, Follower!',
      '100: Cheerer cheered 100 bits! Thank you!',
    ]);
    const { recentEvents } = require('../src/bot/channelEvents');
    assert.deepEqual(recentEvents(A.id).map((e) => e.type), ['cheer', 'follow', 'raid', 'sub']);
  });

  await t.test('going live posts to Discord once, with the title', async () => {
    const eventStore = require('../src/bot/eventStore');
    eventStore.updateSetting(A.id, 'online', {
      enabled: true, discordWebhook: 'https://discord.com/api/webhooks/123/abc-DEF', message: '@everyone {channel} is live: {title} ({game}) {link}',
    });
    const online = { event: { broadcaster_user_id: A.id, broadcaster_user_login: A.login, broadcaster_user_name: A.displayName, type: 'live' } };
    lastSocket().receive('notification', online, 'stream.online');
    lastSocket().receive('notification', online, 'stream.online'); // Twitch sent it twice.
    await tick();
    assert.equal(discordPosts.length, 1);
    assert.equal(discordPosts[0].content, '@everyone StreamerA is live: Big tournament (Chess) https://twitch.tv/streamer_a');
    assert.deepEqual(discordPosts[0].allowed_mentions, { parse: ['everyone', 'roles'] });
  });

  await t.test('a test event from the dashboard goes through the same way', async () => {
    const result = await bot.testEvent(A, 'resub', 'Normal_User');
    assert.equal(result.said, 'Normal_User resubscribed for 12 months! (Tier 1)');
    assert.equal(sentMessages().at(-1), '100: Normal_User resubscribed for 12 months! (Tier 1)');
    const { recentEvents } = require('../src/bot/channelEvents');
    assert.equal(recentEvents(A.id)[0].test, true);
    assert.match((await bot.testEvent(B, 'follow', 'X')).skipped, /off/);
  });

  await t.test('moderation: delete and warn, then a timeout; as the bot, or else as the streamer', async () => {
    const moderationStore = require('../src/bot/moderationStore');
    const streamerTokens = require('../src/streamerTokens');
    moderationStore.updateFilter(A.id, 'links', { enabled: true });
    moderationStore.updateFilter(B.id, 'links', { enabled: true });
    streamerTokens.save({ id: B.id, login: B.login }, {
      access_token: 'streamer-b', refresh_token: 'r', scope: ['moderator:manage:chat_messages', 'moderator:manage:banned_users'],
    });
    const modCalls = () => apiCalls.filter((c) => c.url.includes('/moderation/'));
    const before = modCalls().length;

    // Channel A: the bot is a moderator.
    lastSocket().receive('notification', chatEvent('100', 'Spammer', '66', '!ping cheap-followers.com'), 'channel.chat.message');
    await tick();
    const [deleted] = modCalls().slice(before);
    assert.equal(deleted.method, 'DELETE');
    assert.match(deleted.url, /broadcaster_id=100&moderator_id=7&message_id=/);
    assert.equal(sentMessages().at(-1), '100: Spammer, please ask a moderator before posting links.');
    assert.notEqual(sentMessages().at(-2), '100: Pong!', 'a caught message is not answered as a command');

    lastSocket().receive('notification', chatEvent('100', 'Spammer', '66', 'again cheap-followers.com'), 'channel.chat.message');
    await tick();
    const ban = modCalls().at(-1);
    assert.equal(ban.method, 'POST');
    assert.deepEqual(ban.body, { data: { user_id: '66', duration: 60, reason: 'Links: other links (KjeldBot)' } });
    assert.deepEqual(bot.moderationStatus(A.id).recent.map((r) => r.action), ['2nd time: 1 minute timeout', '1st time: warning']);

    // Channel B: the bot is no moderator: refused, then the streamer's login works.
    lastSocket().receive('notification', chatEvent('200', 'Spammer', '66', 'cheap-followers.com'), 'channel.chat.message');
    await tick();
    const asStreamer = apiCalls.filter((c) => c.url.includes('/moderation/') && c.token === 'streamer');
    assert.equal(asStreamer.length, 1);
    assert.match(asStreamer[0].url, /broadcaster_id=200&moderator_id=200&/);
    assert.equal(bot.moderationStatus(B.id).problem, null);
    assert.equal(bot.moderationStatus(B.id).recent[0].action, '1st time: warning');

    // Moderators are never checked.
    const modEvent = chatEvent('100', 'Mod', '55', 'look at cheap-followers.com');
    modEvent.event.badges = [{ set_id: 'moderator' }];
    lastSocket().receive('notification', modEvent, 'channel.chat.message');
    await tick();
    assert.equal(bot.moderationStatus(A.id).recent.length, 2);
  });

  await t.test('users only see their own channel; admins see all', () => {
    const normal = bot.getStatus({ channelId: A.id, isAdmin: false });
    assert.equal('channels' in normal, false);
    assert.equal(bot.getStatus({ channelId: '999' }).myChannel, null);
    assert.equal(status().channels.length, 3);
  });

  await t.test('when everyone removes the bot, it goes back to idle', async () => {
    const before = apiCalls.length;
    await bot.leaveChannel(A.id);
    const deleted = apiCalls.slice(before).filter((c) => c.method === 'DELETE').map((c) => c.url.split('id=')[1]);
    assert.equal(deleted.length, 4); // Chat and the three event subscriptions.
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
