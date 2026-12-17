// What the bot does when something happens on Twitch (table event_messages): per channel
// and per event type, whether it says something in chat, and what. The "online" type is
// different: it posts to Discord (through a webhook) when the stream starts.
//
// A channel only has rows for the types the streamer changed; everything else uses the
// defaults in EVENT_TYPES. Used by the dashboard (src/api.js) and ./channelEvents.js.

const { db } = require('../db');
const { CommandError } = require('./commandStore');
const { encrypt, decrypt } = require('../secrets');

const MAX_MESSAGE_LENGTH = 500; // Twitch's limit for one chat message.
const MAX_DISCORD_LENGTH = 2000; // Discord's limit for one message.
const MAX_MIN_AMOUNT = 1000000;

// Every event type, in the order the dashboard shows them.
//   label      name on the dashboard
//   enabled    on by default?
//   message    the default text
//   variables  what can be used in the text, besides {channel} and {random}
//   min        label of the "at least" setting, if the type has one
const EVENT_TYPES = {
  follow: {
    label: 'Follow',
    enabled: false, // Off: follow bots can flood a chat.
    message: 'Thanks for the follow, {user}!',
    variables: ['user'],
  },
  sub: {
    label: 'New sub',
    enabled: true,
    message: 'Thank you for subscribing, {user}! ({tier})',
    variables: ['user', 'tier'],
  },
  resub: {
    label: 'Resub',
    enabled: true,
    message: '{user} resubscribed for {months} months! ({tier})',
    variables: ['user', 'months', 'streak', 'tier', 'message'],
  },
  giftsub: {
    label: 'Gifted sub',
    enabled: true,
    message: '{user} gifted a sub to {recipient}! Thank you!',
    variables: ['user', 'recipient', 'tier', 'total'],
  },
  communitygift: {
    label: 'Gifted subs to the community',
    enabled: true,
    message: '{user} gifted {count} subs to the community! Thank you!',
    variables: ['user', 'count', 'tier', 'total'],
  },
  raid: {
    label: 'Raid',
    enabled: true,
    message: '{user} is raiding with {viewers} viewers! Welcome, raiders!',
    variables: ['user', 'viewers'],
    min: 'Only for raids with at least this many viewers',
  },
  cheer: {
    label: 'Bits',
    enabled: true,
    message: '{user} cheered {bits} bits! Thank you!',
    variables: ['user', 'bits', 'message'],
    min: 'Only for at least this many bits',
  },
  online: {
    label: 'Stream started (Discord)',
    enabled: false, // Needs a Discord webhook first.
    message: '{channel} is live: {title} {link}',
    variables: ['title', 'game', 'link'],
  },
};

const TYPES = Object.keys(EVENT_TYPES);

function checkType(type) {
  if (!TYPES.includes(type)) throw new CommandError(`Unknown event "${String(type).slice(0, 30)}".`, 404);
  return type;
}

// A Discord webhook address: https://discord.com/api/webhooks/<id>/<token>.
const WEBHOOK_PATTERN = /^https:\/\/(?:canary\.|ptb\.)?(?:discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/;

const toSetting = (type, row) => {
  const base = EVENT_TYPES[type];
  return {
    type,
    label: base.label,
    variables: ['channel', ...base.variables],
    minLabel: base.min || null,
    enabled: row ? row.enabled === 1 : base.enabled,
    message: row ? row.message : base.message,
    defaultMessage: base.message,
    minAmount: row ? row.min_amount : 0,
    ...(type === 'online' && { hasWebhook: Boolean(row && row.discord_webhook) }),
  };
};

// Every event type's settings for one channel, defaults filled in.
function listSettings(channelId) {
  const rows = new Map(db.prepare('SELECT * FROM event_messages WHERE channel_id = ?').all(channelId).map((r) => [r.type, r]));
  return TYPES.map((type) => toSetting(type, rows.get(type)));
}

function getSetting(channelId, type) {
  checkType(type);
  return toSetting(type, db.prepare('SELECT * FROM event_messages WHERE channel_id = ? AND type = ?').get(channelId, type));
}

// Changes any of { enabled, message, minAmount, discordWebhook } for one type.
// discordWebhook (online only): the address, or '' to remove it. Everything is checked
// first, so a bad value changes nothing.
function updateSetting(channelId, type, changes) {
  checkType(type);
  const current = getSetting(channelId, type);
  const row = db.prepare('SELECT discord_webhook FROM event_messages WHERE channel_id = ? AND type = ?').get(channelId, type);
  let webhook = row ? row.discord_webhook : '';

  const next = { enabled: current.enabled, message: current.message, minAmount: current.minAmount };
  if (changes.enabled !== undefined) next.enabled = Boolean(changes.enabled);
  if (changes.message !== undefined) {
    const message = String(changes.message).trim();
    const max = type === 'online' ? MAX_DISCORD_LENGTH : MAX_MESSAGE_LENGTH;
    if (!message) throw new CommandError('The message cannot be empty.');
    if (message.length > max) throw new CommandError(`The message is too long (at most ${max} characters).`);
    next.message = message;
  }
  if (changes.minAmount !== undefined) {
    const amount = Number(changes.minAmount);
    if (!Number.isInteger(amount) || amount < 0 || amount > MAX_MIN_AMOUNT) {
      throw new CommandError('"At least" must be a whole number, 0 or more.');
    }
    next.minAmount = amount;
  }
  if (changes.discordWebhook !== undefined) {
    if (type !== 'online') throw new CommandError('Only "Stream started" posts to Discord.');
    const address = String(changes.discordWebhook).trim();
    if (address && !WEBHOOK_PATTERN.test(address)) {
      throw new CommandError('That is not a Discord webhook address. In Discord: Server Settings, Integrations, Webhooks, Copy Webhook URL.');
    }
    webhook = address ? encrypt(address) : '';
  }
  if (type === 'online' && next.enabled && !webhook) {
    throw new CommandError('Add a Discord webhook address first.');
  }

  db.prepare(`
    INSERT INTO event_messages (channel_id, type, enabled, message, min_amount, discord_webhook)
    VALUES (@channelId, @type, @enabled, @message, @minAmount, @webhook)
    ON CONFLICT (channel_id, type) DO UPDATE SET
      enabled = excluded.enabled, message = excluded.message, min_amount = excluded.min_amount,
      discord_webhook = excluded.discord_webhook, updated_at = datetime('now')
  `).run({ channelId, type, enabled: next.enabled ? 1 : 0, message: next.message, minAmount: next.minAmount, webhook });
  return getSetting(channelId, type);
}

// The Discord webhook address of a channel (decrypted), or null.
function getDiscordWebhook(channelId) {
  const row = db.prepare("SELECT discord_webhook FROM event_messages WHERE channel_id = ? AND type = 'online'").get(channelId);
  if (!row || !row.discord_webhook) return null;
  try {
    return decrypt(row.discord_webhook);
  } catch {
    return null; // TOKEN_ENCRYPTION_KEY changed: the streamer has to enter it again.
  }
}

module.exports = { EVENT_TYPES, TYPES, listSettings, getSetting, updateSetting, getDiscordWebhook };
