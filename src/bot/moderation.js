// Moderation filters: checking chat messages against a channel's filters (settings in
// ./moderationStore.js), and what the bot does when one breaks a rule:
//
//   first time            the message is deleted and the bot says the filter's message
//   again within 10 min   deleted, and a timeout of the filter's `timeout` seconds
//                         (a filter with timeout 0 only ever deletes)
//
// Blocked sites (a setting of the Links filter) skip the warning: the bot deletes the
// message and gives a timeout or a ban right away, also when the Links filter is off.
//
// The streamer and moderators are never checked; each filter can also skip VIPs,
// subscribers and regulars. Messages from Shared Chat partner channels are not checked
// (the bot cannot moderate another channel).
//
// Deleting and timing out need permission from Twitch: the bot's own (when it is a
// moderator in the channel, with a bot account connected after v0.7.0), or else the
// streamer's (see src/streamerTokens.js). How that is done: the `actions` in ./bot.js.
//
// Strikes, !permit and the recent actions are kept in memory (gone after a restart).

const store = require('./moderationStore');
const regulars = require('./regularStore');
const { containsKeyword } = require('./commandRules');

const STRIKE_WINDOW_MS = 10 * 60 * 1000;
const PERMIT_MS = 60 * 1000;
const MAX_RECENT = 50;

// Top-level domains that count as a link without http:// or www. ("file.txt" is no link).
const TLDS = [
  'com', 'net', 'org', 'io', 'gg', 'tv', 'co', 'uk', 'nl', 'de', 'fr', 'be', 'eu', 'me', 'ly', 'to', 'xyz',
  'info', 'biz', 'app', 'dev', 'ru', 'cn', 'us', 'ca', 'link', 'live', 'site', 'online', 'shop', 'store',
  'club', 'ai', 'tk', 'ml', 'ga', 'cf', 'gq', 'pw', 'cc', 'ws', 'fm', 'gl', 'top', 'vip', 'win', 'click',
  'art', 'fun', 'icu', 'cam', 'lol', 'page', 'blog', 'news', 'stream', 'games', 'chat', 'social', 'sh',
  'im', 'is', 'it', 'es', 'pl', 'se', 'no', 'dk', 'fi', 'ch', 'at', 'au', 'nz', 'jp', 'kr', 'in', 'br',
  'mx', 'ar', 'tr', 'ua', 'cz', 'pt', 'gr', 'ro', 'hu', 'sk', 'su', 'cx', 'nu', 'bz', 'gd', 'tw', 'hk',
  'sg', 'my', 'ph', 'id', 'vn', 'za',
];
const LINK_PATTERN = new RegExp(
  `(?:https?://(?<anyHost>[^\\s/?#]+)|(?<![\\p{L}\\p{N}_.@-])(?:www\\.)?(?<host>(?:[\\p{L}\\p{N}-]+\\.)+(?:${TLDS.join('|')}))(?![\\p{L}\\p{N}_-]))`,
  'giu',
);

const permits = new Map(); // "channelId:login" -> until (ms)

// !permit <name>: this viewer may post one link... or more, for PERMIT_MS.
function permit(channelId, login, now = Date.now()) {
  permits.set(`${channelId}:${login.toLowerCase()}`, now + PERMIT_MS);
}
const isPermitted = (channelId, login, now) => (permits.get(`${channelId}:${login}`) || 0) > now;

const hasBadge = (event, ...names) => (event.badges || []).some((badge) => names.includes(badge.set_id));

// The text the chatter typed, without emotes (emote names like "LUL" are not shouting).
function typedText(event) {
  const fragments = event.message.fragments;
  if (!Array.isArray(fragments) || fragments.length === 0) return event.message.text;
  return fragments.filter((f) => f.type === 'text' || f.type === 'mention').map((f) => f.text).join('');
}

// The websites in a text: ['youtube.com', ...], lowercase, without "www.".
function findLinks(text) {
  return [...text.matchAll(LINK_PATTERN)]
    .map((match) => (match.groups.anyHost || match.groups.host).toLowerCase().replace(/^www\./, '').replace(/:\d+$/, ''));
}

const isAllowedHost = (host, domains) => domains.some((domain) => host === domain || host.endsWith(`.${domain}`));

// Does this message break this filter? Returns true or false.
function breaks(filter, event, text) {
  switch (filter.type) {
    case 'links':
      return findLinks(text).some((host) => !isAllowedHost(host, filter.allowedDomains));
    case 'caps': {
      const letters = text.match(/\p{L}/gu) || [];
      if (letters.length < filter.minLength) return false;
      const capitals = letters.filter((letter) => letter !== letter.toLowerCase()).length;
      return (capitals / letters.length) * 100 >= filter.percent;
    }
    case 'words':
      return filter.words.some((word) => containsKeyword(event.message.text, word));
    case 'emotes':
      return (event.message.fragments || []).filter((f) => f.type === 'emote').length > filter.max;
    default:
      return false;
  }
}

// Is this chatter skipped by this filter?
function isExempt(filter, event) {
  return filter.exempt.some((group) => {
    if (group === 'vip') return hasBadge(event, 'vip');
    if (group === 'subscriber') return hasBadge(event, 'subscriber', 'founder');
    if (group === 'regular') return regulars.isRegular(event.broadcaster_user_id, event.chatter_user_login);
    return false;
  });
}

// The blocked site in this message (see blockedDomains in ./moderationStore.js), or null.
// Everyone is checked except the streamer and moderators: no exempt groups, no !permit.
function findBlockedSite(event, linksFilter) {
  if (!linksFilter || linksFilter.blockedDomains.length === 0) return null;
  if (hasBadge(event, 'broadcaster', 'moderator')) return null;
  return findLinks(typedText(event)).find((host) => isAllowedHost(host, linksFilter.blockedDomains)) || null;
}

// The first filter (in the page's order) this message breaks, or null.
function findViolation(event, filters, now = Date.now()) {
  if (hasBadge(event, 'broadcaster', 'moderator')) return null;
  const text = typedText(event);
  return filters.find((filter) => filter.enabled
    && !isExempt(filter, event)
    && !(filter.type === 'links' && isPermitted(event.broadcaster_user_id, event.chatter_user_login, now))
    && breaks(filter, event, text)) || null;
}

// actions: { deleteMessage(channelId, messageId), timeout(channelId, userId, seconds, reason),
// say(channelId, text) }; deleteMessage and timeout return true when it worked. A timeout
// with seconds null is a ban.
function createModeration(actions, now = Date.now) {
  const strikes = new Map(); // "channelId:userId" -> time of the last strike
  const recent = new Map(); // channelId -> [{ time, user, filter, action, text }], newest last

  function remember(channelId, entry) {
    const list = recent.get(channelId) || [];
    list.push(entry);
    if (list.length > MAX_RECENT) list.shift();
    recent.set(channelId, list);
  }

  // Checks one chat message (Twitch's channel.chat.message event). Returns true when a
  // filter caught it: then the bot does not answer it as a command either.
  async function check(event) {
    const channelId = event.broadcaster_user_id;
    const all = store.listFilters(channelId);
    const time = now();
    const blocked = findBlockedSite(event, all.find((filter) => filter.type === 'links'));
    if (blocked) return punishBlocked(event, all.find((filter) => filter.type === 'links'), blocked, time);

    const filters = all.filter((filter) => filter.enabled);
    if (filters.length === 0) return false;
    const filter = findViolation(event, filters, time);
    if (!filter) return false;

    const key = `${channelId}:${event.chatter_user_id}`;
    const again = time - (strikes.get(key) ?? -Infinity) < STRIKE_WINDOW_MS;
    strikes.set(key, time);

    // Promise.resolve().then(...): also catches an action that throws right away.
    const attempt = (fn) => Promise.resolve().then(fn).catch(() => false);
    const deleted = await attempt(() => actions.deleteMessage(channelId, event.message_id));
    let timedOut = false;
    if (again && filter.timeout > 0) {
      timedOut = await attempt(() => actions.timeout(channelId, event.chatter_user_id, filter.timeout, `${filter.label} filter (KjeldBot)`));
    }
    let action = 'warned';
    if (timedOut) action = `timeout of ${filter.timeout} s`;
    else if (deleted) action = 'deleted, warned';
    else action = 'could not delete: no permission';
    remember(channelId, {
      time: new Date(time).toISOString(),
      user: event.chatter_user_name,
      type: filter.type,
      filter: filter.label,
      action,
      text: event.message.text.slice(0, 100),
    });
    console.log(`Bot: ${filter.label} filter in #${event.broadcaster_user_login}: ${event.chatter_user_login} (${action})`);
    await Promise.resolve().then(() => actions.say(channelId, filter.message.replace(/\{user\}/gi, event.chatter_user_name)))
      .catch((err) => console.error('Bot: moderation message failed:', err.message));
    return true;
  }

  // A blocked site: delete, then a timeout or ban right away (blockedAction).
  async function punishBlocked(event, links, site, time) {
    const channelId = event.broadcaster_user_id;
    const attempt = (fn) => Promise.resolve().then(fn).catch(() => false);
    const deleted = await attempt(() => actions.deleteMessage(channelId, event.message_id));
    const reason = `Blocked site ${site} (KjeldBot)`;
    let action = deleted ? 'deleted' : 'could not delete: no permission';
    if (links.blockedAction !== 'delete') {
      const seconds = links.blockedAction === 'ban' ? null : links.blockedTimeout;
      if (await attempt(() => actions.timeout(channelId, event.chatter_user_id, seconds, reason))) {
        action = seconds === null ? 'banned' : `timeout of ${seconds} s`;
      } else {
        action += links.blockedAction === 'ban' ? ', could not ban' : ', could not time out';
      }
    }
    remember(channelId, {
      time: new Date(time).toISOString(),
      user: event.chatter_user_name,
      type: 'links',
      filter: `Blocked site (${site})`,
      action,
      text: event.message.text.slice(0, 100),
    });
    console.log(`Bot: blocked site ${site} in #${event.broadcaster_user_login}: ${event.chatter_user_login} (${action})`);
    if (links.blockedMessage) {
      await Promise.resolve().then(() => actions.say(channelId, links.blockedMessage.replace(/\{user\}/gi, event.chatter_user_name)))
        .catch((err) => console.error('Bot: moderation message failed:', err.message));
    }
    return true;
  }

  // The channel's recent actions, newest first.
  const recentActions = (channelId) => (recent.get(channelId) || []).slice().reverse();

  return { check, recentActions };
}

module.exports = {
  createModeration, findViolation, findBlockedSite, findLinks, permit, PERMIT_MS, STRIKE_WINDOW_MS,
};
