// Moderation filters: their settings per channel (table moderation_filters). What they
// do with chat messages: ./moderation.js. Managed on /<username>/moderation.
//
// Every filter has the same base settings:
//   enabled   on or off (all off until the streamer turns them on)
//   exempt    groups the filter skips: any of vip, subscriber, regular. The streamer and
//             moderators are always skipped.
//   timeout   seconds of timeout when someone breaks the rule again within 10 minutes
//             (the first time is a warning). 0 = only delete the message, never a timeout.
//   message   what the bot says in chat when it acts ({user} is the chatter)
// plus their own settings (see FILTERS).
//
// The Links filter also has "blocked sites" (blockedDomains): very bad links (scams,
// shock sites) that are always caught, also when the Links filter is off, for VIPs,
// subscribers, regulars and viewers with !permit. No warning first: the bot acts right
// away with blockedAction ('delete', 'timeout' for blockedTimeout seconds, or 'ban').

const { db } = require('../db');
const { CommandError } = require('./commandRules');

const EXEMPT_GROUPS = ['vip', 'subscriber', 'regular'];
const MAX_TIMEOUT = 1209600; // 14 days: Twitch's longest timeout.
const MAX_MESSAGE_LENGTH = 300;
const MAX_WORDS = 200;
const MAX_DOMAINS = 50;
const BLOCKED_ACTIONS = ['delete', 'timeout', 'ban'];

// The filters, in the order the page shows them.
//   label     name on the page
//   does      what it catches
//   defaults  its own settings (besides the base settings)
const FILTERS = {
  links: {
    label: 'Links',
    does: 'Links to websites. Moderators can allow one viewer a link with !permit <name> (for 60 seconds).',
    message: '{user}, please ask a moderator before posting links.',
    defaults: {
      allowedDomains: ['clips.twitch.tv'],
      blockedDomains: [],
      blockedAction: 'timeout',
      blockedTimeout: 600,
      blockedMessage: '{user}, that site is not allowed here.',
    },
  },
  caps: {
    label: 'Capital letters',
    does: 'Messages that are mostly CAPITAL LETTERS. Emotes do not count.',
    message: '{user}, please do not use so many capital letters.',
    defaults: { minLength: 15, percent: 70 },
  },
  words: {
    label: 'Banned words',
    does: 'Words or phrases you do not want in your chat (whole words, upper or lower case).',
    message: '{user}, that word is not allowed here.',
    defaults: { words: [] },
  },
  emotes: {
    label: 'Emote spam',
    does: 'Messages with too many emotes.',
    message: '{user}, please do not spam emotes.',
    defaults: { max: 15 },
  },
};
const FILTER_TYPES = Object.keys(FILTERS);

const BASE_DEFAULTS = { exempt: [], timeout: 60 };

function defaultsFor(type) {
  return { enabled: false, ...BASE_DEFAULTS, message: FILTERS[type].message, ...FILTERS[type].defaults };
}

function mustBeType(type) {
  if (!FILTERS[type]) throw new CommandError(`Unknown filter "${String(type).slice(0, 30)}". Use: ${FILTER_TYPES.join(', ')}.`, 404);
}

const wholeNumber = (value, min, max, what) => {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new CommandError(`${what} must be a whole number, from ${min} to ${max}.`);
  }
  return number;
};

// A list of short texts: trimmed, lowercase, without empty ones and doubles.
function cleanList(list, max, what) {
  if (!Array.isArray(list)) throw new CommandError(`${what} must be a list.`);
  const clean = [...new Set(list.map((item) => String(item).trim().toLowerCase()).filter(Boolean))];
  if (clean.length > max) throw new CommandError(`At most ${max} ${what.toLowerCase()}.`);
  if (clean.some((item) => item.length > 100)) throw new CommandError(`${what}: at most 100 characters each.`);
  return clean;
}

// "https://www.YouTube.com/watch" -> "youtube.com".
function cleanDomain(text) {
  return text.replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0];
}

// Checks the changes for one filter type and returns the checked values.
function checkChanges(type, changes) {
  const clean = {};
  if (changes.enabled !== undefined) clean.enabled = Boolean(changes.enabled);
  if (changes.exempt !== undefined) {
    if (!Array.isArray(changes.exempt) || changes.exempt.some((group) => !EXEMPT_GROUPS.includes(group))) {
      throw new CommandError(`exempt must be a list of: ${EXEMPT_GROUPS.join(', ')}.`);
    }
    clean.exempt = EXEMPT_GROUPS.filter((group) => changes.exempt.includes(group));
  }
  if (changes.timeout !== undefined) clean.timeout = wholeNumber(changes.timeout, 0, MAX_TIMEOUT, 'The timeout');
  if (changes.message !== undefined) {
    const message = String(changes.message).trim();
    if (!message) throw new CommandError('The message cannot be empty.');
    if (message.length > MAX_MESSAGE_LENGTH) throw new CommandError(`The message is too long (at most ${MAX_MESSAGE_LENGTH} characters).`);
    clean.message = message;
  }
  if (type === 'links' && changes.allowedDomains !== undefined) {
    // Cleaned first, so "https://www.youtube.com/x" and "youtube.com" become one.
    clean.allowedDomains = [...new Set(cleanList(changes.allowedDomains, MAX_DOMAINS, 'Allowed sites').map(cleanDomain).filter(Boolean))];
  }
  if (type === 'links') {
    if (changes.blockedDomains !== undefined) {
      clean.blockedDomains = [...new Set(cleanList(changes.blockedDomains, MAX_DOMAINS, 'Blocked sites').map(cleanDomain).filter(Boolean))];
    }
    if (changes.blockedAction !== undefined) {
      if (!BLOCKED_ACTIONS.includes(changes.blockedAction)) throw new CommandError(`blockedAction must be one of: ${BLOCKED_ACTIONS.join(', ')}.`);
      clean.blockedAction = changes.blockedAction;
    }
    if (changes.blockedTimeout !== undefined) clean.blockedTimeout = wholeNumber(changes.blockedTimeout, 1, MAX_TIMEOUT, 'The blocked sites timeout');
    if (changes.blockedMessage !== undefined) {
      const message = String(changes.blockedMessage).trim();
      if (message.length > MAX_MESSAGE_LENGTH) throw new CommandError(`The message is too long (at most ${MAX_MESSAGE_LENGTH} characters).`);
      clean.blockedMessage = message; // Empty: the bot says nothing.
    }
  }
  if (type === 'caps') {
    if (changes.minLength !== undefined) clean.minLength = wholeNumber(changes.minLength, 1, 500, 'The minimum length');
    if (changes.percent !== undefined) clean.percent = wholeNumber(changes.percent, 1, 100, 'The percentage');
  }
  if (type === 'words' && changes.words !== undefined) clean.words = cleanList(changes.words, MAX_WORDS, 'Words');
  if (type === 'emotes' && changes.max !== undefined) clean.max = wholeNumber(changes.max, 1, 500, 'The number of emotes');
  return clean;
}

// One filter with the channel's settings: { type, label, does, enabled, exempt, timeout, message, ... }.
function getFilter(channelId, type) {
  mustBeType(type);
  const row = db.prepare('SELECT enabled, settings FROM moderation_filters WHERE channel_id = ? AND type = ?').get(channelId, type);
  const saved = row ? { ...JSON.parse(row.settings), enabled: row.enabled === 1 } : {};
  return { type, label: FILTERS[type].label, does: FILTERS[type].does, ...defaultsFor(type), ...saved };
}

const listFilters = (channelId) => FILTER_TYPES.map((type) => getFilter(channelId, type));

// changes: any of the base settings and the type's own settings.
function updateFilter(channelId, type, changes) {
  mustBeType(type);
  const clean = checkChanges(type, changes || {});
  if (Object.keys(clean).length === 0) throw new CommandError('Nothing to change.');
  const { type: _type, label, does, enabled, ...settings } = { ...getFilter(channelId, type), ...clean };
  db.prepare(`
    INSERT INTO moderation_filters (channel_id, type, enabled, settings, updated_at)
    VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT (channel_id, type) DO UPDATE SET
      enabled = excluded.enabled, settings = excluded.settings, updated_at = excluded.updated_at
  `).run(channelId, type, enabled ? 1 : 0, JSON.stringify(settings));
  return getFilter(channelId, type);
}

module.exports = {
  FILTERS, FILTER_TYPES, EXEMPT_GROUPS, BLOCKED_ACTIONS, MAX_TIMEOUT, getFilter, listFilters, updateFilter,
};
