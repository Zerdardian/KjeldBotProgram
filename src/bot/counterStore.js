// Counters (table counters): a number per channel with a name, like "deaths".
//
// In chat (see ./chatCommands.js), for a counter called deaths:
//   !deaths            shows it, with the counter's text ("{name}: {value}" by default)
//   !deaths +1 / -1    adds or takes away (also +5, -3; "+" alone is +1)
//   !deaths =10        sets it
//   !deaths reset      sets it to 0
// Changing is for the groups in `allowed` (default: moderators) and the streamer.
// In any command text: {counter:deaths} shows it, {countup:deaths} adds 1 and shows it.
// Managed on /<username>/counters.
//
// A counter: { name, value, response, allowed, createdBy, createdAt, updatedAt }.
// Counter names follow the command name rules, and cannot be the name of a built-in or
// custom command (and the other way around), so "!deaths" is never two things.

const { db } = require('../db');
const { CommandError, checkAllowed } = require('./commandRules');
const { normalizeName, getCommand } = require('./commandStore');
const { BUILT_IN_NAMES } = require('./builtinCommands');
const { resolveAlias } = require('./aliasStore');

const MAX_VALUE = 1_000_000_000;
const MAX_RESPONSE_LENGTH = 400;
const MAX_COUNTERS = 100; // Per channel.

const toCounter = (row) => row && {
  name: row.name,
  value: row.value,
  response: row.response,
  allowed: JSON.parse(row.allowed),
  createdBy: row.created_by,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
};

function checkValue(value) {
  const number = Number(value);
  if (!Number.isInteger(number) || Math.abs(number) > MAX_VALUE) {
    throw new CommandError(`A counter must be a whole number, from -${MAX_VALUE} to ${MAX_VALUE}.`);
  }
  return number;
}

function checkResponse(response) {
  const clean = String(response ?? '').trim();
  if (!clean) throw new CommandError('The counter needs a text, like "Deaths: {value}".');
  if (clean.length > MAX_RESPONSE_LENGTH) throw new CommandError(`The text is too long (at most ${MAX_RESPONSE_LENGTH} characters).`);
  return clean;
}

function listCounters(channelId) {
  return db.prepare('SELECT * FROM counters WHERE channel_id = ? ORDER BY name').all(channelId).map(toCounter);
}

function getCounter(channelId, name) {
  return toCounter(db.prepare('SELECT * FROM counters WHERE channel_id = ? AND name = ?').get(channelId, name)) || null;
}

// Like getCounter, but throws when it does not exist.
function mustGet(channelId, name) {
  const counter = getCounter(channelId, name);
  if (!counter) throw new CommandError(`Counter ${name} does not exist.`, 404);
  return counter;
}

// settings: { value, response } (both optional).
function addCounter(channelId, name, createdBy, settings = {}) {
  name = normalizeName(name);
  if (BUILT_IN_NAMES.includes(name)) throw new CommandError(`!${name} is a built-in command: pick another name.`);
  if (getCommand(channelId, name)) throw new CommandError(`!${name} is already a command: pick another name.`);
  const aliasOf = resolveAlias(channelId, name);
  if (aliasOf) throw new CommandError(`!${name} is already an alias of !${aliasOf}: pick another name.`);
  const count = db.prepare('SELECT COUNT(*) AS n FROM counters WHERE channel_id = ?').get(channelId).n;
  if (count >= MAX_COUNTERS) throw new CommandError(`A channel can have at most ${MAX_COUNTERS} counters.`);
  const value = settings.value === undefined ? 0 : checkValue(settings.value);
  const label = name.charAt(0).toUpperCase() + name.slice(1);
  const response = settings.response === undefined ? `${label}: {value}` : checkResponse(settings.response);
  const result = db.prepare(`
    INSERT OR IGNORE INTO counters (channel_id, name, value, response, created_by) VALUES (?, ?, ?, ?, ?)
  `).run(channelId, name, value, response, createdBy);
  if (result.changes === 0) throw new CommandError(`Counter ${name} already exists.`);
  return getCounter(channelId, name);
}

// changes: any of { value, response, allowed }. Everything is checked first.
function updateCounter(channelId, name, changes) {
  name = normalizeName(name);
  const columns = {};
  if (changes.value !== undefined) columns.value = checkValue(changes.value);
  if (changes.response !== undefined) columns.response = checkResponse(changes.response);
  if (changes.allowed !== undefined) columns.allowed = JSON.stringify(checkAllowed(changes.allowed));
  if (Object.keys(columns).length === 0) throw new CommandError('Nothing to change: send value, response and/or allowed.');
  mustGet(channelId, name);
  // The column names come from the code above, never from the request.
  const sets = Object.keys(columns).map((column) => `${column} = @${column}`).join(', ');
  db.prepare(`UPDATE counters SET ${sets}, updated_at = datetime('now') WHERE channel_id = @channelId AND name = @name`)
    .run({ ...columns, channelId, name });
  return getCounter(channelId, name);
}

// Adds `amount` (may be negative) and returns the counter. Stays within MAX_VALUE.
function addToCounter(channelId, name, amount) {
  name = normalizeName(name);
  const by = checkValue(amount);
  const counter = mustGet(channelId, name);
  return updateCounter(channelId, name, { value: Math.max(-MAX_VALUE, Math.min(MAX_VALUE, counter.value + by)) });
}

function removeCounter(channelId, name) {
  name = normalizeName(name);
  const result = db.prepare('DELETE FROM counters WHERE channel_id = ? AND name = ?').run(channelId, name);
  if (result.changes === 0) throw new CommandError(`Counter ${name} does not exist.`, 404);
}

module.exports = {
  listCounters, getCounter, addCounter, updateCounter, addToCounter, removeCounter,
};
