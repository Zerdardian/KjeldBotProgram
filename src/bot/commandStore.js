// Custom commands: saving them in the database (table commands) and the rules for them.
// Both the dashboard (src/api.js) and chat (!command, see ./chatCommands.js) use these
// functions, so the rules are the same everywhere.
//
// A command: { name, response, enabled, cooldown, allowed, keywords, aliases, timer, useCount,
//              createdBy, createdAt, updatedAt }
//   aliases   other names for it, e.g. ['dc'] for !discord (see ./aliasStore.js)
//   cooldown  seconds before it answers again in the same channel (0 = no cooldown)
//   allowed   who may use it: ['everyone'], or groups from GROUPS, e.g. ['moderator', 'vip'].
//             [] = only the streamer. The streamer can always use their own commands.
//   keywords  words that also trigger it without "!", e.g. ['discord']
//   timer     the bot also posts it on its own: { minutes, messages, liveOnly }, every
//             `minutes` minutes once `messages` chat messages came in since its last
//             post; liveOnly: only while the stream is live. minutes 0 = no timer.
//             See ./timers.js.

const { db } = require('../db');
const { BUILT_IN_NAMES } = require('./builtinCommands');
const aliases = require('./aliasStore');
const {
  CommandError, GROUPS, checkCooldown, checkAllowed, checkKeywords,
} = require('./commandRules');

const NAME_PATTERN = /^[a-z0-9_]{1,25}$/;
const MAX_RESPONSE_LENGTH = 500; // Twitch's limit for one chat message.
const MIN_TIMER_MINUTES = 1;
const MAX_TIMER_MINUTES = 1440; // A day.
const MAX_TIMER_MESSAGES = 1000;
// Names the bot already uses itself (see ./builtinCommands.js).
const RESERVED_NAMES = new Set(BUILT_IN_NAMES);

// "!Discord" -> "discord". Throws if the name is not allowed. (A leading "!" is
// accepted, because in chat people type "!command add !discord ...".)
function normalizeName(name) {
  const clean = String(name || '').trim().replace(/^!/, '').toLowerCase();
  if (!NAME_PATTERN.test(clean)) {
    throw new CommandError('A command name can only have letters, numbers and _ (at most 25), without spaces or !.');
  }
  return clean;
}

function checkResponse(response) {
  const clean = String(response || '').trim();
  if (!clean) throw new CommandError('The command needs a text for the bot to say.');
  if (clean.length > MAX_RESPONSE_LENGTH) {
    throw new CommandError(`The text is too long (at most ${MAX_RESPONSE_LENGTH} characters).`);
  }
  return clean;
}

// { minutes, messages, liveOnly } -> the same, checked. Missing parts keep `current`.
function checkTimer(timer, current) {
  if (!timer || typeof timer !== 'object' || Array.isArray(timer)) {
    throw new CommandError('timer must look like { "minutes": 15, "messages": 5, "liveOnly": true }.');
  }
  const minutes = Number(timer.minutes ?? current.minutes);
  if (!Number.isInteger(minutes) || (minutes !== 0 && (minutes < MIN_TIMER_MINUTES || minutes > MAX_TIMER_MINUTES))) {
    throw new CommandError(`The timer must be a whole number of minutes, from ${MIN_TIMER_MINUTES} to ${MAX_TIMER_MINUTES} (0 = off).`);
  }
  const messages = Number(timer.messages ?? current.messages);
  if (!Number.isInteger(messages) || messages < 0 || messages > MAX_TIMER_MESSAGES) {
    throw new CommandError(`The chat messages between timer posts must be a whole number, from 0 to ${MAX_TIMER_MESSAGES}.`);
  }
  return { minutes, messages, liveOnly: Boolean(timer.liveOnly ?? current.liveOnly) };
}

const toCommand = (row) => row && {
  name: row.name,
  response: row.response,
  enabled: row.enabled === 1,
  cooldown: row.cooldown_seconds,
  allowed: JSON.parse(row.allowed),
  keywords: JSON.parse(row.keywords),
  aliases: aliases.aliasesOf(row.channel_id, row.name),
  timer: { minutes: row.timer_minutes, messages: row.timer_messages, liveOnly: row.timer_live_only === 1 },
  useCount: row.use_count,
  createdBy: row.created_by,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
};

function listCommands(channelId) {
  return db.prepare('SELECT * FROM commands WHERE channel_id = ? ORDER BY name').all(channelId).map(toCommand);
}

function getCommand(channelId, name) {
  return toCommand(db.prepare('SELECT * FROM commands WHERE channel_id = ? AND name = ?').get(channelId, name));
}

// Throws "does not exist" if an UPDATE or DELETE changed no rows.
function mustExist(result, name) {
  if (result.changes === 0) throw new CommandError(`Command !${name} does not exist.`, 404);
}

function addCommand(channelId, name, response, createdBy) {
  name = normalizeName(name);
  if (RESERVED_NAMES.has(name)) throw new CommandError(`!${name} is a built-in command and cannot be used.`);
  // A counter (./counterStore.js) answers to its own name in chat.
  if (db.prepare('SELECT 1 FROM counters WHERE channel_id = ? AND name = ?').get(channelId, name)) {
    throw new CommandError(`!${name} is already a counter: pick another name.`);
  }
  const aliasOf = aliases.resolveAlias(channelId, name);
  if (aliasOf) throw new CommandError(`!${name} is already an alias of !${aliasOf}: pick another name.`);
  response = checkResponse(response);
  try {
    db.prepare('INSERT INTO commands (channel_id, name, response, created_by) VALUES (?, ?, ?, ?)')
      .run(channelId, name, response, createdBy);
  } catch (err) {
    // The primary key (channel_id, name) makes sure a name exists only once per channel.
    if (err.code === 'SQLITE_CONSTRAINT_PRIMARYKEY') {
      throw new CommandError(`Command !${name} already exists. Use edit to change it.`);
    }
    throw err;
  }
  return getCommand(channelId, name);
}

// Changes one or more settings of a command. changes: any of
// { response, enabled, cooldown, allowed, keywords, timer }. Everything is checked first, so a
// bad value changes nothing.
function updateCommand(channelId, name, changes) {
  name = normalizeName(name);
  const columns = {};
  if (changes.response !== undefined) columns.response = checkResponse(changes.response);
  if (changes.enabled !== undefined) columns.enabled = changes.enabled ? 1 : 0;
  if (changes.cooldown !== undefined) columns.cooldown_seconds = checkCooldown(changes.cooldown);
  if (changes.allowed !== undefined) columns.allowed = JSON.stringify(checkAllowed(changes.allowed));
  if (changes.keywords !== undefined) columns.keywords = JSON.stringify(checkKeywords(changes.keywords));
  if (changes.timer !== undefined) {
    const current = getCommand(channelId, name);
    if (!current) throw new CommandError(`Command !${name} does not exist.`, 404);
    const timer = checkTimer(changes.timer, current.timer);
    columns.timer_minutes = timer.minutes;
    columns.timer_messages = timer.messages;
    columns.timer_live_only = timer.liveOnly ? 1 : 0;
  }
  if (Object.keys(columns).length === 0) {
    throw new CommandError('Nothing to change: send response, enabled, cooldown, allowed, keywords and/or timer.');
  }

  // The column names come from the code above, never from the request.
  const sets = Object.keys(columns).map((column) => `${column} = @${column}`).join(', ');
  mustExist(db.prepare(`
    UPDATE commands SET ${sets}, updated_at = datetime('now') WHERE channel_id = @channelId AND name = @name
  `).run({ ...columns, channelId, name }), name);
  return getCommand(channelId, name);
}

const editCommand = (channelId, name, response) => updateCommand(channelId, name, { response });
const setEnabled = (channelId, name, enabled) => updateCommand(channelId, name, { enabled });

function removeCommand(channelId, name) {
  name = normalizeName(name);
  mustExist(db.prepare('DELETE FROM commands WHERE channel_id = ? AND name = ?').run(channelId, name), name);
  aliases.removeAliasesOf(channelId, name);
}

// The commands of a channel with a timer that is on (see ./timers.js).
function listTimers(channelId) {
  return db.prepare('SELECT * FROM commands WHERE channel_id = ? AND enabled = 1 AND timer_minutes > 0 ORDER BY name')
    .all(channelId).map(toCommand);
}

// Counts one use and returns the new total (for {count}).
function recordUse(channelId, name) {
  return db.prepare(`
    UPDATE commands SET use_count = use_count + 1 WHERE channel_id = ? AND name = ? RETURNING use_count
  `).get(channelId, name).use_count;
}

module.exports = {
  CommandError,
  GROUPS,
  normalizeName,
  listCommands,
  getCommand,
  addCommand,
  updateCommand,
  editCommand,
  setEnabled,
  removeCommand,
  recordUse,
  listTimers,
};
