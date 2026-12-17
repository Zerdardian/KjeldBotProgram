// Moderation filters: their settings per channel (table moderation_filters). What they
// do with chat messages: ./moderation.js. Managed on /<username>/moderation and
// /<username>/moderation/<filter>.
//
// Every filter has:
//   enabled      on or off (all off until the streamer turns them on)
//   exempt       groups the filter skips: any of vip, subscriber, regular. The streamer and
//                moderators are always skipped.
//   forgetAfter  minutes: an offence is forgotten when someone has had no offence for a
//                rule this long. Then they start at the first punishment again.
//
// What happens is decided by RULES. A rule has:
//   punishments  the punishment ladder: [first time, second time, ...]. After the last
//                step, the last one repeats. A step is { action: 'warn' } (the message is
//                deleted and the bot says the rule's message), { action: 'timeout',
//                seconds }, or { action: 'ban' }. Timeouts and bans also delete the message.
//   message      what the bot says ({user}: the chatter, {punishment}: "a warning",
//                "a 10 minute timeout", "a ban"). Empty: the bot says nothing.
//
// Rules per filter:
//   links   `other`: links not on the allowed list and on none of the lists. Plus `lists`
//           of sites, each its own rule (e.g. "Blocked sites": a ban right away).
//   words   `lists` of words, each its own rule (e.g. "Mild" with a warning first, "Slurs"
//           with a ban).
//   caps, emotes: one rule (punishments and message on the filter itself).
// A list can be `strict`: then it also catches VIPs, subscribers, regulars and viewers
// with !permit, and it works while the filter itself is off.

const crypto = require('crypto');
const { db } = require('../db');
const { CommandError } = require('./commandRules');

const EXEMPT_GROUPS = ['vip', 'subscriber', 'regular'];
const ACTIONS = ['warn', 'timeout', 'ban'];
const MAX_TIMEOUT = 1209600; // 14 days: Twitch's longest timeout.
const MAX_FORGET_AFTER = 525600; // A year, in minutes.
const MAX_STEPS = 10;
const MAX_LISTS = 20;
const MAX_MESSAGE_LENGTH = 300;
const MAX_WORDS = 200;
const MAX_DOMAINS = 50;

const WARN_THEN_TIMEOUT = [{ action: 'warn' }, { action: 'timeout', seconds: 60 }];

// The filters, in the order the pages show them.
//   label     name on the page
//   does      what it catches
//   defaults  its own settings (besides enabled, exempt and forgetAfter)
const FILTERS = {
  links: {
    label: 'Links',
    does: 'Links to websites. Moderators can allow one viewer a link with !permit <name> (for 60 seconds).',
    defaults: {
      allowedDomains: ['clips.twitch.tv'],
      other: { punishments: WARN_THEN_TIMEOUT, message: '{user}, please ask a moderator before posting links.' },
      lists: [],
    },
  },
  caps: {
    label: 'Capital letters',
    does: 'Messages that are mostly CAPITAL LETTERS. Emotes do not count.',
    defaults: {
      minLength: 15, percent: 70, punishments: WARN_THEN_TIMEOUT, message: '{user}, please do not use so many capital letters.',
    },
  },
  words: {
    label: 'Banned words',
    does: 'Words or phrases you do not want in your chat (whole words, upper or lower case). Each list has its own punishments.',
    defaults: {
      lists: [{
        id: 'banned', name: 'Banned words', words: [], strict: false,
        punishments: WARN_THEN_TIMEOUT, message: '{user}, that word is not allowed here.',
      }],
    },
  },
  emotes: {
    label: 'Emote spam',
    does: 'Messages with too many emotes.',
    defaults: { max: 15, punishments: WARN_THEN_TIMEOUT, message: '{user}, please do not spam emotes.' },
  },
};
const FILTER_TYPES = Object.keys(FILTERS);

// forgetAfter: a week by default, so repeat offenders are remembered; the streamer can change it.
const BASE_DEFAULTS = { enabled: false, exempt: [], forgetAfter: 10080 };

const copy = (value) => JSON.parse(JSON.stringify(value));
const defaultsFor = (type) => ({ ...BASE_DEFAULTS, ...copy(FILTERS[type].defaults) });

function mustBeType(type) {
  if (!FILTERS[type]) throw new CommandError(`Unknown filter "${String(type).slice(0, 30)}". Use: ${FILTER_TYPES.join(', ')}.`, 404);
}

// ---------- Settings saved by older versions ----------

// Before v0.8.0 a filter had one `timeout` (a warning first, then that timeout), banned
// words were one list, and Links had separate blocked sites. Turned into the new shape
// when read; saved in the new shape at the next change.
function upgrade(type, saved) {
  if (!('timeout' in saved) && !('blockedDomains' in saved) && !Array.isArray(saved.words)) return saved;
  const s = { ...saved };
  const ladder = s.timeout > 0 ? [{ action: 'warn' }, { action: 'timeout', seconds: s.timeout }] : [{ action: 'warn' }];
  if (type === 'links') {
    if ('timeout' in s || 'message' in s) s.other = { punishments: ladder, message: s.message ?? FILTERS.links.defaults.other.message };
    if (s.blockedDomains?.length) {
      const step = { delete: { action: 'warn' }, ban: { action: 'ban' } }[s.blockedAction] || { action: 'timeout', seconds: s.blockedTimeout || 600 };
      s.lists = [{
        id: 'blocked', name: 'Blocked sites', domains: s.blockedDomains, strict: true,
        punishments: [step], message: s.blockedMessage ?? '',
      }];
    }
    for (const key of ['timeout', 'message', 'blockedDomains', 'blockedAction', 'blockedTimeout', 'blockedMessage']) delete s[key];
  } else if (type === 'words') {
    if (Array.isArray(s.words)) {
      s.lists = [{
        ...FILTERS.words.defaults.lists[0], words: s.words, punishments: ladder,
        message: s.message ?? FILTERS.words.defaults.lists[0].message,
      }];
    }
    for (const key of ['timeout', 'message', 'words']) delete s[key];
  } else if ('timeout' in s) {
    s.punishments = ladder;
    delete s.timeout;
  }
  return s;
}

// ---------- Checking changes ----------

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

const cleanDomains = (list, what) => [...new Set(cleanList(list, MAX_DOMAINS, what).map(cleanDomain).filter(Boolean))];

// A punishment ladder: 1 to MAX_STEPS steps of warn, timeout (with seconds) or ban.
function cleanPunishments(steps, where) {
  if (!Array.isArray(steps) || steps.length === 0 || steps.length > MAX_STEPS) {
    throw new CommandError(`${where}: give 1 to ${MAX_STEPS} punishments.`);
  }
  return steps.map((step, i) => {
    const action = step?.action;
    if (!ACTIONS.includes(action)) throw new CommandError(`${where}: punishment ${i + 1} must be one of: ${ACTIONS.join(', ')}.`);
    if (action !== 'timeout') return { action };
    return { action, seconds: wholeNumber(step.seconds, 1, MAX_TIMEOUT, `${where}: the timeout of punishment ${i + 1}`) };
  });
}

function cleanMessage(message, where) {
  const text = String(message ?? '').trim();
  if (text.length > MAX_MESSAGE_LENGTH) throw new CommandError(`${where}: the message is too long (at most ${MAX_MESSAGE_LENGTH} characters).`);
  return text; // Empty: the bot says nothing.
}

// A rule: { punishments, message }.
const cleanRule = (rule, where) => ({
  punishments: cleanPunishments(rule?.punishments, where),
  message: cleanMessage(rule?.message, where),
});

// The lists of links or words. Every list keeps its id (offences are counted per list);
// a new list (without id) gets one.
function cleanLists(lists, itemsKey) {
  if (!Array.isArray(lists)) throw new CommandError('lists must be a list.');
  if (lists.length > MAX_LISTS) throw new CommandError(`At most ${MAX_LISTS} lists.`);
  const ids = new Set();
  return lists.map((list, i) => {
    const name = String(list?.name ?? '').trim();
    if (!name || name.length > 40) throw new CommandError(`List ${i + 1} needs a name of 1 to 40 characters.`);
    let id = typeof list.id === 'string' && /^[a-z0-9]{1,16}$/.test(list.id) ? list.id : crypto.randomBytes(4).toString('hex');
    while (ids.has(id)) id = crypto.randomBytes(4).toString('hex');
    ids.add(id);
    const items = itemsKey === 'domains'
      ? cleanDomains(list.domains ?? [], `"${name}"`)
      : cleanList(list.words ?? [], MAX_WORDS, `"${name}"`);
    return { id, name, [itemsKey]: items, strict: Boolean(list.strict), ...cleanRule(list, `"${name}"`) };
  });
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
  if (changes.forgetAfter !== undefined) {
    clean.forgetAfter = wholeNumber(changes.forgetAfter, 1, MAX_FORGET_AFTER, 'Forget offences after (minutes)');
  }
  if (type === 'links') {
    if (changes.allowedDomains !== undefined) clean.allowedDomains = cleanDomains(changes.allowedDomains, 'Allowed sites');
    if (changes.other !== undefined) clean.other = cleanRule(changes.other, 'Other links');
    if (changes.lists !== undefined) clean.lists = cleanLists(changes.lists, 'domains');
  }
  if (type === 'words' && changes.lists !== undefined) clean.lists = cleanLists(changes.lists, 'words');
  if (type === 'caps' || type === 'emotes') {
    if (changes.punishments !== undefined) clean.punishments = cleanPunishments(changes.punishments, FILTERS[type].label);
    if (changes.message !== undefined) clean.message = cleanMessage(changes.message, FILTERS[type].label);
  }
  if (type === 'caps') {
    if (changes.minLength !== undefined) clean.minLength = wholeNumber(changes.minLength, 1, 500, 'The minimum length');
    if (changes.percent !== undefined) clean.percent = wholeNumber(changes.percent, 1, 100, 'The percentage');
  }
  if (type === 'emotes' && changes.max !== undefined) clean.max = wholeNumber(changes.max, 1, 500, 'The number of emotes');
  return clean;
}

// ---------- Reading and saving ----------

// One filter with the channel's settings: { type, label, does, enabled, exempt, forgetAfter, ... }.
function getFilter(channelId, type) {
  mustBeType(type);
  const row = db.prepare('SELECT enabled, settings FROM moderation_filters WHERE channel_id = ? AND type = ?').get(channelId, type);
  const saved = row ? { ...upgrade(type, JSON.parse(row.settings)), enabled: row.enabled === 1 } : {};
  return { type, label: FILTERS[type].label, does: FILTERS[type].does, ...defaultsFor(type), ...saved };
}

const listFilters = (channelId) => FILTER_TYPES.map((type) => getFilter(channelId, type));

// changes: any of the settings above.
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

// ---------- Offences (table moderation_strikes) ----------

// Counts one more offence of this user for this rule, and returns which time it is
// (1 = first). An offence longer than forgetAfterMinutes ago is forgotten.
function addStrike(channelId, userId, rule, forgetAfterMinutes, now = Date.now()) {
  const row = db.prepare('SELECT count, last_at FROM moderation_strikes WHERE channel_id = ? AND user_id = ? AND rule = ?')
    .get(channelId, userId, rule);
  const count = row && now - row.last_at < forgetAfterMinutes * 60000 ? row.count + 1 : 1;
  db.prepare(`
    INSERT INTO moderation_strikes (channel_id, user_id, rule, count, last_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (channel_id, user_id, rule) DO UPDATE SET count = excluded.count, last_at = excluded.last_at
  `).run(channelId, userId, rule, count, now);
  // Old offences are of no use anymore: clean up now and then.
  if (Math.random() < 0.01) {
    db.prepare('DELETE FROM moderation_strikes WHERE last_at < ?').run(now - MAX_FORGET_AFTER * 60000);
  }
  return count;
}

module.exports = {
  FILTERS, FILTER_TYPES, EXEMPT_GROUPS, ACTIONS, MAX_TIMEOUT, MAX_STEPS, MAX_FORGET_AFTER,
  getFilter, listFilters, updateFilter, addStrike,
};
