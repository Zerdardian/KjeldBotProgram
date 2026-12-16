// Custom commands: saving them in the database (table commands) and the rules for them.
// Both the dashboard (src/api.js) and chat (!command, see ./chatCommands.js) use these
// functions, so the rules are the same everywhere.

const { db } = require('../db');

const NAME_PATTERN = /^[a-z0-9_]{1,25}$/;
const MAX_RESPONSE_LENGTH = 500; // Twitch's limit for one chat message.
// Names the bot already uses itself.
const RESERVED_NAMES = new Set(['command', 'commands', 'ping']);

// A mistake by the user (bad name, command does not exist, ...). The message can be
// shown as-is: the API answers with `status` (400, or 404 when the command does not
// exist), the chat bot replies with the message.
class CommandError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
    this.expose = true;
  }
}

// "!Discord" -> "discord". Throws if the name is not allowed.
function normalizeName(name) {
  const clean = String(name || '').trim().replace(/^!/, '').toLowerCase();
  if (!NAME_PATTERN.test(clean)) {
    throw new CommandError('A command name can only have letters, numbers and _ (at most 25).');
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
  useCount: row.use_count,
  createdBy: row.created_by,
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

function editCommand(channelId, name, response) {
  name = normalizeName(name);
  response = checkResponse(response);
  mustExist(db.prepare(`
    UPDATE commands SET response = ?, updated_at = datetime('now') WHERE channel_id = ? AND name = ?
  `).run(response, channelId, name), name);
  return getCommand(channelId, name);
}

function setEnabled(channelId, name, enabled) {
  name = normalizeName(name);
  mustExist(db.prepare(`
    UPDATE commands SET enabled = ?, updated_at = datetime('now') WHERE channel_id = ? AND name = ?
  `).run(enabled ? 1 : 0, channelId, name), name);
  return getCommand(channelId, name);
}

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
  CommandError, normalizeName, listCommands, getCommand, addCommand, editCommand, setEnabled, removeCommand, recordUse,
};
