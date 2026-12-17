// The Twitch chat bot. One bot account (connected by an admin) that chats in every
// channel it has been added to. It runs inside the dashboard server, which controls it
// through the functions at the bottom of this file (see src/api.js).
//
// How it talks to Twitch:
// - Reading chat: EventSub over one WebSocket. Twitch sends a "welcome" message with
//   a session id; we then subscribe that session to "channel.chat.message" events,
//   once for every channel. Every channel also gets subscriptions for its events
//   (follows, subs, raids, going live): see EVENT_SUBSCRIPTIONS and ./channelEvents.js.
// - Sending chat: a normal Twitch API call (POST /chat/messages). See say() for how
//   Shared Chat is handled.
// Docs: https://dev.twitch.tv/docs/eventsub/handling-websocket-events/

const { helix, refreshToken, validateToken, getAppToken, forgetAppToken } = require('../twitch');
const { loadToken, saveToken } = require('./tokenStore');
const channelStore = require('./channelStore');
const { handleChatMessage } = require('./chatCommands');
const { createStreamInfo } = require('./streamInfo');
const channelEvents = require('./channelEvents');

const EVENTSUB_URL = 'wss://eventsub.wss.twitch.tv/ws';
const MAX_MESSAGES = 50; // Recent chat messages kept per channel, for the dashboard.
const RECONNECT_DELAY_MS = 5000;
// After Twitch refused to let the bot chat as a "chat bot" in a channel, wait this long
// before trying again (in the meantime it chats the normal way).
const APP_TOKEN_RETRY_MS = 10 * 60 * 1000;

// The events of a channel the bot listens to, besides chat (bits come with chat
// messages). All with the bot account's own token: no permissions from the streamer.
//   chat.notification  subs, resubs, gifted subs, raids (as Twitch shows them in chat)
//   follow             needs the bot to be a moderator in the channel
//   stream.online      for the "stream started" post on Discord
const EVENT_SUBSCRIPTIONS = [
  { type: 'channel.chat.notification', version: '1', condition: (id, botId) => ({ broadcaster_user_id: id, user_id: botId }) },
  { type: 'channel.follow', version: '2', condition: (id, botId) => ({ broadcaster_user_id: id, moderator_user_id: botId }) },
  { type: 'stream.online', version: '1', condition: (id) => ({ broadcaster_user_id: id }) },
];
const EVENT_SUBSCRIPTION_TYPES = EVENT_SUBSCRIPTIONS.map((s) => s.type);

// The bot as a whole.
//   stopped     turned off by an admin (or never started)
//   idle        on, but not added to any channel yet, so not connected
//   connecting  connecting to Twitch
//   connected   connected and reading chat
//   error       something went wrong; see lastError
const state = { status: 'stopped', lastError: null };

// Per channel id: { subscriptionId, eventSubscriptionIds, error, eventWarning, messages,
// sharedChatWarning, appTokenRetryAt }. subscriptionId set = reading its chat.
// eventWarning: some events could not be subscribed to (the channel still works).
const channelState = new Map();

let token = null; // The bot account's tokens (from data/bot-token.json).
let ws = null; // The current EventSub WebSocket.
let stopping = false; // True when we close the connection on purpose.
let keepaliveSeconds = 10;
let keepaliveTimer = null;
let reconnectTimer = null;
let validateTimer = null;

// An error the dashboard can show as-is (the API answers with status 400 and this message).
function userError(message) {
  const err = new Error(message);
  err.status = 400;
  err.expose = true;
  return err;
}

function setStatus(status, lastError = null) {
  state.status = status;
  state.lastError = lastError;
  console.log(`Bot: ${status}${lastError ? ` (${lastError})` : ''}`);
}

function info(channelId) {
  if (!channelState.has(channelId)) {
    channelState.set(channelId, {
      subscriptionId: null,
      eventSubscriptionIds: [],
      error: null,
      eventWarning: null,
      messages: [],
      sharedChatWarning: null,
      appTokenRetryAt: 0,
    });
  }
  return channelState.get(channelId);
}

// Gives up: closes the connection and shows the error on the dashboard.
function fail(message) {
  stopping = true;
  clearTimers();
  setStatus('error', message);
  if (ws) ws.close();
}

function clearTimers() {
  clearTimeout(keepaliveTimer);
  clearTimeout(reconnectTimer);
  clearInterval(validateTimer);
}

// ---------- Twitch API calls with automatic token refresh ----------

let refreshing = null; // Shared, so two calls that both see an expired token refresh only once.

async function refreshAccessToken() {
  if (!refreshing) {
    refreshing = refreshToken(token.refreshToken)
      .then((fresh) => {
        token = { ...token, accessToken: fresh.access_token, refreshToken: fresh.refresh_token };
        saveToken(token);
      })
      .catch(() => {
        throw userError('The bot account login has expired. An admin must connect the bot account again.');
      })
      .finally(() => { refreshing = null; });
  }
  return refreshing;
}

// Like helix(), but when the access token has expired (401), refresh it and try once more.
async function api(method, path, body) {
  let response = await helix(token.accessToken, method, path, body);
  if (response.status === 401) {
    await refreshAccessToken();
    response = await helix(token.accessToken, method, path, body);
  }
  return response;
}

// Channel information (live since, game, title, followers) for !uptime and the like,
// asked with the bot account's token.
const streamInfo = createStreamInfo((method, path) => api(method, path));

// ---------- Starting and stopping the bot (admin) ----------

async function start() {
  if (['idle', 'connecting', 'connected'].includes(state.status)) return;

  token = loadToken();
  if (!token) throw userError('Connect the bot account first.');
  stopping = false;
  state.lastError = null;

  // Twitch asks apps to check their tokens every hour.
  validateTimer = setInterval(async () => {
    if (!(await validateToken(token.accessToken))) {
      await refreshAccessToken().catch((err) => fail(err.message));
    }
  }, 60 * 60 * 1000);

  connectIfNeeded();
}

function stop() {
  stopping = true;
  clearTimers();
  if (ws) ws.close(); // Twitch removes the chat subscriptions when the socket closes.
  else setStatus('stopped');
}

// Twitch closes a connection that has no subscriptions after 10 seconds. So we only
// connect when there is at least one channel, and wait as "idle" otherwise.
function connectIfNeeded() {
  if (ws) return;
  if (channelStore.loadChannels().length === 0) {
    setStatus('idle');
    return;
  }
  setStatus('connecting');
  connect(EVENTSUB_URL);
}

// ---------- Channels (added and removed by users on the dashboard) ----------

// Adds the bot to a channel. channel: { id, login, displayName } of the logged-in user.
async function joinChannel(channel) {
  channelStore.addChannel(channel);
  const entry = info(channel.id);
  entry.error = null;
  console.log(`Bot: added to #${channel.login}`);

  if (state.status === 'idle') connectIfNeeded(); // The welcome message subscribes all channels.
  else if (state.status === 'connected' && !entry.subscriptionId) await subscribeToChat(channel);
  // stopped/error/connecting: the channel is saved and gets joined when the bot connects.
}

async function leaveChannel(channelId) {
  const channel = channelStore.loadChannels().find((c) => c.id === channelId);
  channelStore.removeChannel(channelId);
  const entry = channelState.get(channelId);
  const subscriptionIds = entry ? [entry.subscriptionId, ...entry.eventSubscriptionIds].filter(Boolean) : [];
  channelState.delete(channelId);
  if (channel) console.log(`Bot: removed from #${channel.login}`);

  if (ws) {
    for (const id of subscriptionIds) {
      await api('DELETE', `/eventsub/subscriptions?id=${id}`).catch(() => {});
    }
  }
  // No channels left: close the connection and wait (onclose sets "idle").
  if (channelStore.loadChannels().length === 0 && ws) ws.close();
}

// Asks Twitch to send this session every chat message in one channel.
// A failure only affects that channel (e.g. the bot is banned there).
async function subscribeToChat(channel, sessionId = ws.sessionId) {
  const response = await api('POST', '/eventsub/subscriptions', {
    type: 'channel.chat.message',
    version: '1',
    condition: { broadcaster_user_id: channel.id, user_id: token.botId },
    transport: { method: 'websocket', session_id: sessionId },
  });
  const entry = info(channel.id);
  if (response.ok) {
    const { data } = await response.json();
    entry.subscriptionId = data[0].id;
    entry.error = null;
    await subscribeToEvents(channel, sessionId);
  } else {
    entry.subscriptionId = null;
    entry.error = `Twitch refused (${response.status}): ${await response.text()}`;
    console.error(`Bot: could not join #${channel.login}: ${entry.error}`);
  }
}

// Asks Twitch for the events of one channel (EVENT_SUBSCRIPTIONS). A refusal only
// gives a warning on the dashboard: chat and commands still work without them.
async function subscribeToEvents(channel, sessionId) {
  const entry = info(channel.id);
  entry.eventSubscriptionIds = [];
  const refused = [];
  for (const sub of EVENT_SUBSCRIPTIONS) {
    const response = await api('POST', '/eventsub/subscriptions', {
      type: sub.type,
      version: sub.version,
      condition: sub.condition(channel.id, token.botId),
      transport: { method: 'websocket', session_id: sessionId },
    });
    if (response.ok) {
      const { data } = await response.json();
      entry.eventSubscriptionIds.push(data[0].id);
    } else {
      refused.push(sub.type);
      console.warn(`Bot: no ${sub.type} for #${channel.login} (${response.status}): ${await response.text()}`);
    }
  }
  entry.eventWarning = refused.length ? eventWarningFor(refused) : null;
}

function eventWarningFor(types) {
  const names = { 'channel.chat.notification': 'subs and raids', 'channel.follow': 'follows', 'stream.online': 'going live' };
  const what = types.map((t) => names[t] || t).join(', ');
  const hint = types.includes('channel.follow') ? ' For follows, make the bot a moderator in your channel.' : '';
  return `Twitch did not send the bot these events: ${what}.${hint}`;
}

// ---------- The EventSub WebSocket ----------

// Opens a WebSocket. isReconnect: Twitch asked us to move to a new server; the old
// socket stays open until the new one is ready, and the subscriptions move along.
function connect(url, isReconnect = false) {
  const socket = new WebSocket(url);
  socket.isReconnect = isReconnect;
  if (!isReconnect) ws = socket;

  socket.onmessage = (event) => {
    handleMessage(socket, JSON.parse(event.data)).catch((err) => fail(err.message));
  };

  socket.onclose = () => {
    if (socket !== ws) return; // An old socket we replaced: nothing to do.
    ws = null;
    clearTimeout(keepaliveTimer);
    // The connection is gone, and with it every chat subscription.
    for (const entry of channelState.values()) {
      entry.subscriptionId = null;
      entry.eventSubscriptionIds = [];
    }

    if (stopping) {
      if (state.status !== 'error') setStatus('stopped');
    } else if (channelStore.loadChannels().length === 0) {
      setStatus('idle');
    } else {
      // Lost the connection without asking for it: try again in a few seconds.
      setStatus('connecting', `Connection lost, reconnecting in ${RECONNECT_DELAY_MS / 1000} seconds`);
      reconnectTimer = setTimeout(() => connect(EVENTSUB_URL), RECONNECT_DELAY_MS);
    }
  };
}

// Twitch sends a message (at least a keepalive) every few seconds. If nothing arrives
// for too long, the connection is dead: close it, and onclose reconnects.
function resetKeepalive(socket) {
  if (socket !== ws) return;
  clearTimeout(keepaliveTimer);
  keepaliveTimer = setTimeout(() => socket.close(), (keepaliveSeconds + 5) * 1000);
}

async function handleMessage(socket, message) {
  const type = message.metadata.message_type;
  resetKeepalive(socket);

  if (type === 'session_welcome') {
    keepaliveSeconds = message.payload.session.keepalive_timeout_seconds;
    socket.sessionId = message.payload.session.id;
    if (socket.isReconnect) {
      // The new socket is ready: switch to it and close the old one.
      const oldSocket = ws;
      ws = socket;
      if (oldSocket) oldSocket.close();
    } else {
      for (const channel of channelStore.loadChannels()) await subscribeToChat(channel, socket.sessionId);
    }
    resetKeepalive(socket);
    setStatus('connected');
  } else if (type === 'notification' && message.metadata.subscription_type === 'channel.chat.message') {
    await onChatMessage(message.payload.event);
  } else if (type === 'notification' && EVENT_SUBSCRIPTION_TYPES.includes(message.metadata.subscription_type)) {
    await onChannelEvent(message.metadata.subscription_type, message.payload.event);
  } else if (type === 'session_reconnect') {
    connect(message.payload.session.reconnect_url, true);
  } else if (type === 'revocation') {
    // Twitch stopped one subscription, e.g. the bot was banned or a channel was deleted.
    const { id, type: subscriptionType, condition, status } = message.payload.subscription;
    const entry = info(condition.broadcaster_user_id);
    if (subscriptionType === 'channel.chat.message') {
      entry.subscriptionId = null;
      entry.error = `Twitch stopped sending this chat: ${status}`;
    } else {
      entry.eventSubscriptionIds = entry.eventSubscriptionIds.filter((s) => s !== id);
      entry.eventWarning = `Twitch stopped sending these events: ${subscriptionType} (${status}).`;
    }
  }
  // 'session_keepalive' needs nothing: resetKeepalive above already handled it.
}

// ---------- Chat ----------

async function onChatMessage(event) {
  // During Shared Chat, Twitch also sends us the messages typed in the partner
  // channels. source_broadcaster_user_id then says which channel it came from.
  const source = event.source_broadcaster_user_id;
  const fromPartner = Boolean(source) && source !== event.broadcaster_user_id;

  const { messages } = info(event.broadcaster_user_id);
  messages.push({
    id: event.message_id,
    user: event.chatter_user_name,
    text: event.message.text,
    time: new Date().toISOString(),
    from: fromPartner ? event.source_broadcaster_user_login : null, // partner channel, or null
  });
  if (messages.length > MAX_MESSAGES) messages.shift();

  // Ignore the bot's own messages, so it never answers itself.
  if (event.chatter_user_id === token.botId) return;

  // Bits come with a chat message.
  if (event.cheer) await onChannelEvent('channel.chat.message', event);

  // Replies only in our own chat: then a command typed in a partner's chat is not
  // answered either (that viewer would never see the answer).
  if (fromPartner && channelStore.getChannel(event.broadcaster_user_id)?.sharedChatOwnOnly !== false) return;

  // Commands (!ping, !command, custom commands): see ./chatCommands.js.
  // A failed reply is only logged: it should not stop the bot.
  await handleChatMessage(event, (text) => say(event.broadcaster_user_id, text), streamInfo)
    .catch((err) => console.error(`Bot: reply in #${event.broadcaster_user_login} failed:`, err.message));
}

// Something happened in a channel (follow, sub, raid, ...): see ./channelEvents.js.
function onChannelEvent(subscriptionType, event) {
  return channelEvents.handleTwitchEvent(subscriptionType, event, eventHelpers);
}

const eventHelpers = { say: (channelId, text) => say(channelId, text), info: streamInfo };

// The dashboard's "Send test" for an event type. channel: { id, login, displayName }.
function testEvent(channel, type, user) {
  return channelEvents.runTest(channel, type, user, eventHelpers);
}

// Sends a chat message with the app token (as a "chat bot"), only to the channel itself
// during Shared Chat. Returns the Twitch response, or null when Twitch did not allow it.
//
// Twitch only allows this when the bot account has the user:bot permission (an admin
// connected it after v0.5.0) and the bot is a moderator in the channel. If not, the
// channel gets a warning on its dashboard, and we try again after APP_TOKEN_RETRY_MS.
async function sayAsChatBot(entry, body) {
  if (Date.now() < entry.appTokenRetryAt) return null;
  const send = async () => helix(await getAppToken(), 'POST', '/chat/messages', { ...body, for_source_only: true });
  let response = await send();
  if (response.status === 401) { // The app token expired early: get a new one, try once more.
    forgetAppToken();
    response = await send();
  }
  // Refused (401/403: no permission; Twitch may also answer 400): use the normal way.
  if (response.status >= 400 && response.status < 500) {
    const reason = await response.text();
    entry.appTokenRetryAt = Date.now() + APP_TOKEN_RETRY_MS;
    entry.sharedChatWarning = 'During Shared Chat the bot\'s replies may also show in partner channels: '
      + `Twitch did not let it chat as a chat bot (${response.status}). Make the bot a moderator in your `
      + 'channel. If it already is, ask an admin to connect the bot account again.';
    console.warn(`Bot: chatting as chat bot refused (${response.status} ${reason}); using the normal way.`);
    return null;
  }
  entry.sharedChatWarning = null;
  return response;
}

// Sends a chat message as the bot account, in one channel.
//
// Shared Chat (streamers sharing one chat): a message sent with the bot's own token
// always shows in every channel of the session; Twitch offers no way to change that.
// A message sent with the app token shows only in this channel (for_source_only).
// So when the channel wants replies in its own chat only, we use the app token, and
// fall back to the bot's own token when Twitch does not allow that.
async function say(channelId, text) {
  if (state.status !== 'connected') throw userError('The bot is not connected.');
  const entry = channelState.get(channelId);
  if (!entry?.subscriptionId) throw userError('The bot is not in this channel.');

  const body = { broadcaster_id: channelId, sender_id: token.botId, message: text };
  const ownOnly = channelStore.getChannel(channelId)?.sharedChatOwnOnly !== false;
  const asChatBot = ownOnly && await sayAsChatBot(entry, body).catch((err) => {
    console.warn(`Bot: chatting as chat bot failed (${err.message}); using the normal way.`);
    return null;
  });
  const response = asChatBot || await api('POST', '/chat/messages', body);
  if (!response.ok) throw new Error(`Sending failed: ${response.status} ${await response.text()}`);
  const { data } = await response.json();
  if (!data[0].is_sent) {
    throw userError(`Twitch did not send the message: ${data[0].drop_reason?.message || 'unknown reason'}`);
  }
}

// ---------- For the dashboard ----------

function channelStatus(channel) {
  const entry = channelState.get(channel.id);
  return {
    login: channel.login,
    displayName: channel.displayName,
    joined: Boolean(entry?.subscriptionId),
    error: entry?.error || null,
    eventWarning: entry?.subscriptionId ? entry.eventWarning || null : null,
    sharedChatOwnOnly: channel.sharedChatOwnOnly,
    sharedChatWarning: channel.sharedChatOwnOnly ? entry?.sharedChatWarning || null : null,
  };
}

// Turns "replies only in my own chat during Shared Chat" on or off for one channel.
// Turning it on (again) tries the chat bot way right away on the next message.
function setSharedChatOwnOnly(channelId, ownOnly) {
  channelStore.setSharedChatOwnOnly(channelId, ownOnly);
  const entry = channelState.get(channelId);
  if (entry) {
    entry.appTokenRetryAt = 0;
    entry.sharedChatWarning = null;
  }
}

// What one user sees: the bot, and their own channel. Admins also see all channels.
function getStatus({ channelId, isAdmin }) {
  const saved = loadToken();
  const channels = channelStore.loadChannels();
  const mine = channels.find((c) => c.id === channelId);
  return {
    status: state.status,
    lastError: state.lastError,
    botAccount: saved ? saved.botLogin : null,
    myChannel: mine
      ? { ...channelStatus(mine), messages: channelState.get(mine.id)?.messages || [] }
      : null,
    ...(isAdmin && { channels: channels.map(channelStatus) }),
  };
}

const isConnected = () => state.status === 'connected';
const hasBotAccount = () => Boolean(loadToken());

module.exports = {
  start, stop, joinChannel, leaveChannel, setSharedChatOwnOnly, say, testEvent, getStatus, isConnected, hasBotAccount,
};
