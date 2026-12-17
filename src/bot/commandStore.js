// Custom commands: saving them in the database (table commands) and the rules for them.
// Both the dashboard (src/api.js) and chat (!command, see ./chatCommands.js) use these
// functions, so the rules are the same everywhere.
//
// A command: { name, response, enabled, cooldown, allowed, keywords, useCount, createdBy,
//              createdAt, updatedAt }
//   cooldown  seconds before it answers again in the same channel (0 = no cooldown)
//   allowed   who may use it: ['everyone'], or groups from GROUPS, e.g. ['moderator', 'vip'].
//             [] = only the streamer. The streamer can always use their own commands.
//   keywords  words that also trigger it without "!", e.g. ['discord']

const { db } = require('../db');
const { BUILT_IN_NAMES } = require('./builtinCommands');
const {
  CommandError, GROUPS, checkCooldown, checkAllowed, checkKeywords,
} = require('./commandRules');

const NAME_PATTERN = /^[a-z0-9_]{1,25}$/;
const MAX_RESPONSE_LENGTH = 500; // Twitch's limit for one chat message.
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

const toCommand = (row) => row && {
  name: row.name,
  response: row.response,
  enabled: row.enabled === 1,
  cooldown: row.cooldown_seconds,
  allowed: JSON.parse(row.allowed),
  keywords: JSON.parse(row.keywords),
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
// { response, enabled, cooldown, allowed, keywords }. Everything is checked first, so a
// bad value changes nothing.
function updateCommand(channelId, name, changes) {
  name = normalizeName(name);
  const columns = {};
  if (changes.response !== undefined) columns.response = checkResponse(changes.response);
  if (changes.enabled !== undefined) columns.enabled = changes.enabled ? 1 : 0;
  if (changes.cooldown !== undefined) columns.cooldown_seconds = checkCooldown(changes.cooldown);
  if (changes.allowed !== undefined) columns.allowed = JSON.stringify(checkAllowed(changes.allowed));
  if (changes.keywords !== undefined) columns.keywords = JSON.stringify(checkKeywords(changes.keywords));
  if (Object.keys(columns).length === 0) {
    throw new CommandError('Nothing to change: send response, enabled, cooldown, allowed and/or keywords.');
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
};
