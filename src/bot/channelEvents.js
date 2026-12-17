// Things that happen in a channel on Twitch: follows, subs, gifted subs, raids, bits and
// the stream going live. Every event goes through this file, in three steps:
//
//   1. toChannelEvent()  turns Twitch's event into one simple shape (below)
//   2. emitter           tells every listener. Listeners today: the chat messages and
//                        the Discord post (this file). Later, on-stream alerts can
//                        listen too: emitter.on('event', (event) => ...)
//   3. recent            the last events per channel, for the dashboard
//
// An event: { type, channelId, channelLogin, channelName, user, userLogin, time, ...details }
//   type      one of the types in ./eventStore.js (follow, sub, resub, giftsub,
//             communitygift, raid, cheer, online)
//   details   per type: months, streak, tier, recipient, count, total, viewers, bits,
//             message (what the viewer wrote with a resub or cheer)
//   test      true for a test from the dashboard

const { EventEmitter } = require('events');
const eventStore = require('./eventStore');
const { fillVariables } = require('./chatCommands');

const MAX_RECENT = 20; // Recent events kept per channel, for the dashboard.
const FOLLOW_GAP_MS = 5000; // At most one follow message per 5 seconds per channel.
const ONLINE_GAP_MS = 10 * 60 * 1000; // Twitch can send "online" twice: post once per 10 minutes.

const emitter = new EventEmitter();
const recent = new Map(); // channelId -> [event, ...], newest last
const lastSaid = new Map(); // "channelId:type" -> time

const TIERS = { 1000: 'Tier 1', 2000: 'Tier 2', 3000: 'Tier 3' };
const tierName = (sub) => (sub.is_prime ? 'Prime' : TIERS[sub.sub_tier] || 'Tier 1');

// ---------- 1. From Twitch's events to ours ----------

// subscriptionType: Twitch's name of the subscription (channel.chat.notification, ...).
// Returns our event, or null when there is nothing to do with it.
function toChannelEvent(subscriptionType, e) {
  const base = {
    channelId: e.broadcaster_user_id,
    channelLogin: e.broadcaster_user_login,
    channelName: e.broadcaster_user_name,
    time: new Date().toISOString(),
  };
  const chatter = {
    user: e.chatter_is_anonymous ? 'An anonymous gifter' : e.chatter_user_name,
    userLogin: e.chatter_is_anonymous ? null : e.chatter_user_login,
  };

  if (subscriptionType === 'channel.follow') {
    return { ...base, type: 'follow', user: e.user_name, userLogin: e.user_login };
  }
  if (subscriptionType === 'stream.online') {
    // Reruns, premieres and the like are not a live stream.
    return e.type === 'live' ? { ...base, type: 'online', user: e.broadcaster_user_name, userLogin: e.broadcaster_user_login } : null;
  }
  if (subscriptionType === 'channel.chat.message') {
    // Bits come with a chat message. In Shared Chat, only bits in this channel itself.
    if (!e.cheer || (e.source_broadcaster_user_id && e.source_broadcaster_user_id !== e.broadcaster_user_id)) return null;
    return { ...base, ...chatter, type: 'cheer', bits: e.cheer.bits, message: e.message?.text || '' };
  }
  if (subscriptionType !== 'channel.chat.notification') return null;
  if (e.source_broadcaster_user_id && e.source_broadcaster_user_id !== e.broadcaster_user_id) return null;

  // The shared_chat_* notices are events in a partner's channel during Shared Chat: not ours.
  switch (e.notice_type) {
    case 'sub':
      return { ...base, ...chatter, type: 'sub', tier: tierName(e.sub), months: 1 };
    case 'resub':
      return {
        ...base, ...chatter, type: 'resub', tier: tierName(e.resub),
        months: e.resub.cumulative_months, streak: e.resub.streak_months ?? '', message: e.message?.text || '',
      };
    case 'sub_gift':
      // Part of a community gift: that one gets one message for all subs together.
      if (e.sub_gift.community_gift_id) return null;
      return {
        ...base, ...chatter, type: 'giftsub', tier: tierName(e.sub_gift),
        recipient: e.sub_gift.recipient_user_name, total: e.sub_gift.cumulative_total ?? '',
      };
    case 'community_sub_gift':
      return {
        ...base, ...chatter, type: 'communitygift', tier: tierName(e.community_sub_gift),
        count: e.community_sub_gift.total, total: e.community_sub_gift.cumulative_total ?? '',
      };
    case 'raid':
      return { ...base, type: 'raid', user: e.raid.user_name, userLogin: e.raid.user_login, viewers: e.raid.viewer_count };
    default:
      return null;
  }
}

// ---------- 2 and 3. Passing an event on ----------

// Tells every listener about an event and remembers it for the dashboard.
function publish(event) {
  const list = recent.get(event.channelId) || [];
  list.push(event);
  if (list.length > MAX_RECENT) list.shift();
  recent.set(event.channelId, list);
  emitter.emit('event', event);
}

// The last events of a channel, newest first.
const recentEvents = (channelId) => (recent.get(channelId) || []).slice().reverse();

// The text for an event, filled in. info: stream information (see ./streamInfo.js) for
// {title} and {game}, only used by "online".
async function messageFor(event, text, info) {
  const values = {
    user: event.user,
    channel: event.channelName,
    months: event.months,
    streak: event.streak,
    tier: event.tier,
    recipient: event.recipient,
    count: event.count,
    total: event.total,
    viewers: event.viewers,
    bits: event.bits,
    message: event.message,
    link: `https://twitch.tv/${event.channelLogin}`,
  };
  if (event.type === 'online' && /\{(title|game)\}/i.test(text)) {
    const channel = info ? await info.channel(event.channelId).catch(() => null) : null;
    values.title = channel?.title || '';
    values.game = channel?.game || '';
  }
  return fillVariables(text, values);
}

// True if this channel said this type of event less than `ms` ago. Otherwise
// remembers now and returns false.
function tooSoon(event, ms) {
  const key = `${event.channelId}:${event.type}`;
  if (Date.now() - (lastSaid.get(key) || 0) < ms) return true;
  lastSaid.set(key, Date.now());
  return false;
}

// Posts a message to a Discord webhook. @everyone and role mentions in the streamer's
// own text work; mentions of users do not.
async function postToDiscord(webhook, content) {
  const response = await fetch(webhook, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, allowed_mentions: { parse: ['everyone', 'roles'] } }),
  });
  if (!response.ok) {
    const err = new Error(`Discord refused the message (${response.status}). Check the webhook address.`);
    err.status = 502;
    err.expose = true; // The dashboard may show this message.
    throw err;
  }
}

// What the bot does with an event, as the streamer set it up (./eventStore.js).
// say(channelId, text): a chat message. info: stream information. Returns what happened,
// for the dashboard's test button: { said } or { posted } or { skipped: reason }.
async function respond(event, { say, info }) {
  const setting = eventStore.getSetting(event.channelId, event.type);
  if (!setting.enabled) return { skipped: `"${setting.label}" is off.` };
  if (event.type === 'cheer' && event.bits < setting.minAmount) return { skipped: `Less than ${setting.minAmount} bits.` };
  if (event.type === 'raid' && event.viewers < setting.minAmount) return { skipped: `Fewer than ${setting.minAmount} viewers.` };

  const text = await messageFor(event, setting.message, info);
  if (event.type === 'online') {
    if (!event.test && tooSoon(event, ONLINE_GAP_MS)) return { skipped: 'Already posted for this stream.' };
    const webhook = eventStore.getDiscordWebhook(event.channelId);
    if (!webhook) return { skipped: 'No Discord webhook set.' };
    await postToDiscord(webhook, text);
    return { posted: text };
  }
  if (event.type === 'follow' && !event.test && tooSoon(event, FOLLOW_GAP_MS)) return { skipped: 'Many follows at once.' };
  await say(event.channelId, text.slice(0, 500));
  return { said: text };
}

// Handles one event from Twitch: passes it on, then answers as set up. Failures are
// only logged: an event must never stop the bot.
async function handleTwitchEvent(subscriptionType, twitchEvent, helpers) {
  const event = toChannelEvent(subscriptionType, twitchEvent);
  if (!event) return null;
  publish(event);
  try {
    return await respond(event, helpers);
  } catch (err) {
    console.error(`Bot: ${event.type} in #${event.channelLogin} failed:`, err.message);
    return { skipped: err.message };
  }
}

// A made-up event for the dashboard's "Send test" button, with example values.
function testEvent(channel, type, user) {
  return {
    type,
    test: true,
    channelId: channel.id,
    channelLogin: channel.login,
    channelName: channel.displayName,
    user: type === 'online' ? channel.displayName : user,
    userLogin: null,
    time: new Date().toISOString(),
    tier: 'Tier 1',
    months: 12,
    streak: 3,
    recipient: 'LuckyViewer',
    count: 5,
    total: 25,
    viewers: 42,
    bits: 100,
    message: 'This is a test',
  };
}

// Runs a test event: passes it on (so a future alert shows it too) and answers it
// as a real one would be. The bits and raid minimums do not apply to a test.
async function runTest(channel, type, user, helpers) {
  eventStore.getSetting(channel.id, type); // Checks the type.
  const event = testEvent(channel, type, user);
  publish(event);
  const setting = eventStore.getSetting(channel.id, type);
  if (!setting.enabled) return { skipped: `"${setting.label}" is off: turn it on to test it.` };
  const text = await messageFor(event, setting.message, helpers.info);
  if (type === 'online') {
    const webhook = eventStore.getDiscordWebhook(channel.id);
    if (!webhook) return { skipped: 'No Discord webhook set.' };
    await postToDiscord(webhook, text);
    return { posted: text };
  }
  await helpers.say(channel.id, text.slice(0, 500));
  return { said: text };
}

module.exports = { emitter, toChannelEvent, handleTwitchEvent, recentEvents, runTest };
