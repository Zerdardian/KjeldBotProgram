// Moderation filters: checking chat messages against a channel's filters (settings and
// rules in ./moderationStore.js), and punishing who breaks one.
//
// Every rule has a punishment ladder: the first offence gets the first punishment, the
// second the second, and so on; after the last step the last one repeats. Offences are
// counted per chatter per rule, and saved (table moderation_strikes), so a restart does
// not forget repeat offenders. A filter's `forgetAfter` says when an offence is forgotten.
// Every punishment deletes the message; a timeout or ban follows if the step says so,
// and the bot says the rule's message (if it has one).
//
// The streamer and moderators are never checked. Each filter can skip VIPs, subscribers
// and regulars; strict lists check them anyway (and ignore !permit, and also work while
// their filter is off). Messages from Shared Chat partner channels are not checked (the
// bot cannot moderate another channel).
//
// Deleting, timing out and banning need permission from Twitch: the bot's own (when it is
// a moderator in the channel, with a bot account connected after v0.7.0), or else the
// streamer's (see src/streamerTokens.js). How that is done: the `actions` in ./bot.js.
//
// !permit and the recent actions are kept in memory (gone after a restart).

const store = require('./moderationStore');
const regulars = require('./regularStore');
const { containsKeyword } = require('./commandRules');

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

// Is this chatter skipped by this filter?
function isExempt(filter, event) {
  return filter.exempt.some((group) => {
    if (group === 'vip') return hasBadge(event, 'vip');
    if (group === 'subscriber') return hasBadge(event, 'subscriber', 'founder');
    if (group === 'regular') return regulars.isRegular(event.broadcaster_user_id, event.chatter_user_login);
    return false;
  });
}

// ---------- Which rule a message breaks ----------
// A rule, as findViolation() returns it: { filter, key, label, punishments, message }.
//   key    what offences are counted by (see addStrike() in ./moderationStore.js)
//   label  for "What the bot did", e.g. "Links: Blocked sites"

const ruleOf = (filter, key, label, rule) => ({
  filter, key, label, punishments: rule.punishments, message: rule.message,
});

// The capital letters filter: is this text mostly capitals?
function shouts(filter, text) {
  const letters = text.match(/\p{L}/gu) || [];
  if (letters.length < filter.minLength) return false;
  const capitals = letters.filter((letter) => letter !== letter.toLowerCase()).length;
  return (capitals / letters.length) * 100 >= filter.percent;
}

// The lists (links or words) of a filter this message breaks: the first matching list.
// strict: only strict lists (true), or only the others (false).
function matchingList(filter, event, text, strict) {
  for (const list of filter.lists || []) {
    if (list.strict !== strict) continue;
    const hit = filter.type === 'links'
      ? findLinks(text).some((host) => isAllowedHost(host, list.domains))
      : list.words.some((word) => containsKeyword(event.message.text, word));
    if (hit) return ruleOf(filter, `${filter.type}:${list.id}`, `${filter.label}: ${list.name}`, list);
  }
  return null;
}

// The normal (not strict) rule of this filter that the message breaks, or null.
function normalRule(filter, event, text) {
  switch (filter.type) {
    case 'links': {
      const list = matchingList(filter, event, text, false);
      if (list) return list;
      const inLists = (host) => filter.lists.some((l) => isAllowedHost(host, l.domains));
      const other = findLinks(text).some((host) => !isAllowedHost(host, filter.allowedDomains) && !inLists(host));
      return other ? ruleOf(filter, 'links:other', `${filter.label}: other links`, filter.other) : null;
    }
    case 'words':
      return matchingList(filter, event, text, false);
    case 'caps':
      return shouts(filter, text) ? ruleOf(filter, 'caps', filter.label, filter) : null;
    case 'emotes': {
      const emotes = (event.message.fragments || []).filter((f) => f.type === 'emote').length;
      return emotes > filter.max ? ruleOf(filter, 'emotes', filter.label, filter) : null;
    }
    default:
      return null;
  }
}

// The rule this message breaks, or null. Strict lists first (whatever the filter's
// on/off, skipped groups and !permit), then the filters that are on, in the page's order.
// filters: every filter of the channel (listFilters()).
function findViolation(event, filters, now = Date.now()) {
  if (hasBadge(event, 'broadcaster', 'moderator')) return null;
  const text = typedText(event);
  for (const filter of filters) {
    const strict = filter.lists ? matchingList(filter, event, text, true) : null;
    if (strict) return strict;
  }
  for (const filter of filters) {
    if (!filter.enabled || isExempt(filter, event)) continue;
    if (filter.type === 'links' && isPermitted(event.broadcaster_user_id, event.chatter_user_login, now)) continue;
    const rule = normalRule(filter, event, text);
    if (rule) return rule;
  }
  return null;
}

// ---------- Punishing ----------

// 1 -> "1st", 2 -> "2nd", 11 -> "11th", 23 -> "23rd".
function ordinal(n) {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${(!teen && { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10]) || 'th'}`;
}

function formatSeconds(seconds) {
  const units = [[86400, 'day'], [3600, 'hour'], [60, 'minute']];
  for (const [size, name] of units) {
    if (seconds % size === 0) return `${seconds / size} ${name}${seconds === size ? '' : 's'}`;
  }
  return `${seconds} second${seconds === 1 ? '' : 's'}`;
}

// For {punishment} in a rule's message: "a warning", "a 10 minute timeout", "a ban".
function punishmentText(step) {
  if (step.action === 'ban') return 'a ban';
  if (step.action === 'timeout') return `a ${formatSeconds(step.seconds).replace(/s$/, '')} timeout`;
  return 'a warning';
}

// The step of the ladder for the n-th offence: after the last step, the last repeats.
const stepFor = (punishments, n) => punishments[Math.min(n, punishments.length) - 1];

// actions: { deleteMessage(channelId, messageId), timeout(channelId, userId, seconds, reason),
// say(channelId, text) }; deleteMessage and timeout return true when it worked. A timeout
// with seconds null is a ban.
function createModeration(actions, now = Date.now) {
  const recent = new Map(); // channelId -> [{ time, user, type, filter, action, text }], newest last

  function remember(channelId, entry) {
    const list = recent.get(channelId) || [];
    list.push(entry);
    if (list.length > MAX_RECENT) list.shift();
    recent.set(channelId, list);
  }

  // Checks one chat message (Twitch's channel.chat.message event). Returns true when a
  // rule caught it: then the bot does not answer it as a command either.
  async function check(event) {
    const channelId = event.broadcaster_user_id;
    const time = now();
    const rule = findViolation(event, store.listFilters(channelId), time);
    if (!rule) return false;

    const count = store.addStrike(channelId, event.chatter_user_id, rule.key, rule.filter.forgetAfter, time);
    const step = stepFor(rule.punishments, count);

    // Promise.resolve().then(...): also catches an action that throws right away.
    const attempt = (fn) => Promise.resolve().then(fn).catch(() => false);
    const deleted = await attempt(() => actions.deleteMessage(channelId, event.message_id));
    let action = step.action === 'warn' ? 'warning' : punishmentText(step).replace(/^a /, '');
    if (step.action !== 'warn') {
      const seconds = step.action === 'ban' ? null : step.seconds;
      const done = await attempt(() => actions.timeout(channelId, event.chatter_user_id, seconds, `${rule.label} (KjeldBot)`));
      if (!done) action = `could not give ${punishmentText(step)}: no permission`;
    }
    if (!deleted) action += ', could not delete: no permission';
    action = `${ordinal(count)} time: ${action}`;

    remember(channelId, {
      time: new Date(time).toISOString(),
      user: event.chatter_user_name,
      type: rule.filter.type,
      filter: rule.label,
      action,
      text: event.message.text.slice(0, 100),
    });
    console.log(`Bot: ${rule.label} in #${event.broadcaster_user_login}: ${event.chatter_user_login} (${action})`);
    if (rule.message) {
      const text = rule.message.replace(/\{user\}/gi, event.chatter_user_name).replace(/\{punishment\}/gi, punishmentText(step));
      await Promise.resolve().then(() => actions.say(channelId, text))
        .catch((err) => console.error('Bot: moderation message failed:', err.message));
    }
    return true;
  }

  // The channel's recent actions, newest first.
  const recentActions = (channelId) => (recent.get(channelId) || []).slice().reverse();

  return { check, recentActions };
}

module.exports = {
  createModeration, findViolation, findLinks, permit, punishmentText, PERMIT_MS,
};
