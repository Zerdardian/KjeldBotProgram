// Regulars: viewers a streamer marked as "regular" in their channel (table regulars).
// Commands can be limited to them (see allowed in ./commandStore.js). Managed on the
// commands page, or in chat with !regular add|remove <name> (see ./chatCommands.js).
//
// Stored by Twitch name: if a regular renames their Twitch account, add them again.

const { db } = require('../db');
const { CommandError } = require('./commandStore');

const LOGIN_PATTERN = /^[a-z0-9_]{3,25}$/;

// "@SomeViewer" -> "someviewer". Throws if it cannot be a Twitch name.
function normalizeLogin(login) {
  const clean = String(login || '').trim().replace(/^@/, '').toLowerCase();
  if (!LOGIN_PATTERN.test(clean)) throw new CommandError(`"${String(login).slice(0, 30)}" is not a Twitch name.`);
  return clean;
}

function listRegulars(channelId) {
  return db.prepare(`
    SELECT login, added_by AS addedBy, added_at AS addedAt FROM regulars WHERE channel_id = ? ORDER BY login
  `).all(channelId);
}

function isRegular(channelId, login) {
  return Boolean(db.prepare('SELECT 1 FROM regulars WHERE channel_id = ? AND login = ?').get(channelId, String(login).toLowerCase()));
}

// Returns the cleaned-up name. Adding someone who is already a regular is an error.
function addRegular(channelId, login, addedBy) {
  login = normalizeLogin(login);
  const result = db.prepare('INSERT OR IGNORE INTO regulars (channel_id, login, added_by) VALUES (?, ?, ?)')
    .run(channelId, login, addedBy);
  if (result.changes === 0) throw new CommandError(`${login} is already a regular.`);
  return login;
}

function removeRegular(channelId, login) {
  login = normalizeLogin(login);
  const result = db.prepare('DELETE FROM regulars WHERE channel_id = ? AND login = ?').run(channelId, login);
  if (result.changes === 0) throw new CommandError(`${login} is not a regular.`, 404);
  return login;
}

module.exports = { normalizeLogin, listRegulars, isRegular, addRegular, removeRegular };
