// Who may do what. Twitch names, compared in lowercase:
//
//   BOT_ADMINS (.env)        may manage the bot itself (bot account, start/stop, who may
//                            log in). Admins can always log in. Only changeable in .env.
//   DASHBOARD_ALLOWED_USERS  may log in and add the bot to their own channel. Two places:
//     (.env)                 a list separated by commas, changeable only in .env
//     table allowed_users    added and removed by an admin on /admin
//
// Someone who is in none of these can still log in as a dashboard moderator of a
// channel (see src/channelAccess.js).

const { db } = require('./db');
const { CommandError } = require('./bot/commandRules');
const { normalizeLogin } = require('./bot/regularStore');

const MAX_ALLOWED = 500; // Accounts added on /admin.

function readList(name) {
  return (process.env[name] || '')
    .split(',')
    .map((login) => login.trim().toLowerCase())
    .filter(Boolean);
}

const isAdmin = (login) => readList('BOT_ADMINS').includes(login.toLowerCase());
const inDatabase = (login) => Boolean(db.prepare('SELECT 1 FROM allowed_users WHERE login = ?').get(login.toLowerCase()));
const isAllowed = (login) => isAdmin(login)
  || readList('DASHBOARD_ALLOWED_USERS').includes(login.toLowerCase())
  || inDatabase(login);

// Everyone who may log in, for /admin: [{ login, source, addedBy, addedAt }], where
// source is 'admin' (BOT_ADMINS), 'env' (DASHBOARD_ALLOWED_USERS) or 'site' (added on /admin).
// Only 'site' entries can be removed on the site.
function listAllowed() {
  const entries = new Map();
  for (const login of readList('BOT_ADMINS')) entries.set(login, { login, source: 'admin' });
  for (const login of readList('DASHBOARD_ALLOWED_USERS')) {
    if (!entries.has(login)) entries.set(login, { login, source: 'env' });
  }
  const rows = db.prepare('SELECT login, added_by AS addedBy, added_at AS addedAt FROM allowed_users').all();
  for (const row of rows) {
    if (!entries.has(row.login)) entries.set(row.login, { ...row, source: 'site' });
  }
  return [...entries.values()].sort((a, b) => a.login.localeCompare(b.login));
}

// Lets one more account log in. Returns its entry.
function addAllowed(login, addedBy) {
  login = normalizeLogin(login);
  if (isAdmin(login)) throw new CommandError(`${login} is a bot admin and can already log in.`);
  if (readList('DASHBOARD_ALLOWED_USERS').includes(login)) {
    throw new CommandError(`${login} is already allowed in .env (DASHBOARD_ALLOWED_USERS).`);
  }
  const count = db.prepare('SELECT COUNT(*) AS n FROM allowed_users').get().n;
  if (count >= MAX_ALLOWED) throw new CommandError(`At most ${MAX_ALLOWED} accounts can be added here.`);
  const result = db.prepare('INSERT OR IGNORE INTO allowed_users (login, added_by) VALUES (?, ?)').run(login, addedBy);
  if (result.changes === 0) throw new CommandError(`${login} is already allowed.`);
  return listAllowed().find((entry) => entry.login === login);
}

// Takes an account added on /admin off the list. Entries from .env stay: change those there.
// The bot stays in their channel; they are logged out on their next page visit, unless
// they are a dashboard moderator somewhere.
function removeAllowed(login) {
  login = normalizeLogin(login);
  const result = db.prepare('DELETE FROM allowed_users WHERE login = ?').run(login);
  if (result.changes > 0) return login;
  if (isAdmin(login)) throw new CommandError(`${login} is a bot admin: change BOT_ADMINS in .env.`);
  if (readList('DASHBOARD_ALLOWED_USERS').includes(login)) {
    throw new CommandError(`${login} is allowed in .env: remove it from DASHBOARD_ALLOWED_USERS there.`);
  }
  throw new CommandError(`${login} is not on the allowed list.`, 404);
}

function warnIfNobodyCanLogIn() {
  if (readList('BOT_ADMINS').length === 0) {
    console.warn('BOT_ADMINS is empty in .env: nobody can connect the bot account, start the bot or allow other accounts.');
  }
}

module.exports = { isAdmin, isAllowed, listAllowed, addAllowed, removeAllowed, warnIfNobodyCanLogIn };
