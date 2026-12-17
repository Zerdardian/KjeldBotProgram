// Command aliases (table command_aliases): other names for a command. With alias "dc"
// for !discord, typing !dc does exactly what !discord does: same text, cooldown, who may
// use it, and use count. Works for custom and built-in commands (e.g. !up for !uptime).
//
// An alias name is free when it is not a built-in, a custom command, a counter, or an
// alias of another command in that channel. The other stores check the other way around
// (a new command or counter cannot take an alias's name). Removing a custom command
// removes its aliases.

const { db } = require('../db');
const { CommandError } = require('./commandRules');

const NAME_PATTERN = /^[a-z0-9_]{1,25}$/;
const MAX_ALIASES = 10; // Per command.

// "!DC" -> "dc". Throws if the name is not allowed.
function cleanAlias(name) {
  const clean = String(name || '').trim().replace(/^!/, '').toLowerCase();
  if (!NAME_PATTERN.test(clean)) {
    throw new CommandError('An alias can only have letters, numbers and _ (at most 25), without spaces.');
  }
  return clean;
}

// The aliases of one command, A to Z.
function aliasesOf(channelId, target) {
  return db.prepare('SELECT alias FROM command_aliases WHERE channel_id = ? AND target = ? ORDER BY alias')
    .all(channelId, target).map((row) => row.alias);
}

// The command an alias stands for, or null.
function resolveAlias(channelId, name) {
  return db.prepare('SELECT target FROM command_aliases WHERE channel_id = ? AND alias = ?').get(channelId, name)?.target || null;
}

// Does this command exist: a built-in or one of the channel's custom commands?
function commandExists(channelId, name) {
  const { getBuiltin } = require('./builtinCommands'); // Here, not at the top: that file needs this one.
  return Boolean(getBuiltin(name)
    || db.prepare('SELECT 1 FROM commands WHERE channel_id = ? AND name = ?').get(channelId, name));
}

// Throws when `alias` cannot be an alias of `target`.
function checkFree(channelId, alias, target) {
  const { getBuiltin } = require('./builtinCommands');
  if (alias === target) throw new CommandError(`!${alias} cannot be an alias of itself.`);
  if (getBuiltin(alias)) throw new CommandError(`!${alias} is a built-in command: pick another alias.`);
  if (db.prepare('SELECT 1 FROM commands WHERE channel_id = ? AND name = ?').get(channelId, alias)) {
    throw new CommandError(`!${alias} is already a command: pick another alias.`);
  }
  if (db.prepare('SELECT 1 FROM counters WHERE channel_id = ? AND name = ?').get(channelId, alias)) {
    throw new CommandError(`!${alias} is already a counter: pick another alias.`);
  }
  const other = resolveAlias(channelId, alias);
  if (other && other !== target) throw new CommandError(`!${alias} is already an alias of !${other}.`);
}

// Replaces all aliases of a command. Everything is checked first: a bad alias changes
// nothing. Returns the aliases as saved.
function setAliases(channelId, target, aliases) {
  if (!Array.isArray(aliases)) throw new CommandError('"aliases" must be a list of names.');
  const clean = [...new Set(aliases.map((a) => String(a).trim()).filter(Boolean).map(cleanAlias))];
  if (clean.length > MAX_ALIASES) throw new CommandError(`At most ${MAX_ALIASES} aliases per command.`);
  for (const alias of clean) checkFree(channelId, alias, target);
  db.transaction(() => {
    db.prepare('DELETE FROM command_aliases WHERE channel_id = ? AND target = ?').run(channelId, target);
    const insert = db.prepare('INSERT INTO command_aliases (channel_id, alias, target) VALUES (?, ?, ?)');
    for (const alias of clean) insert.run(channelId, alias, target);
  })();
  return aliasesOf(channelId, target);
}

// One more alias (from chat: !command alias dc discord). Returns { alias, target }.
function addAlias(channelId, rawAlias, rawTarget) {
  const alias = cleanAlias(rawAlias);
  const target = cleanAlias(rawTarget);
  if (!commandExists(channelId, target)) throw new CommandError(`Command !${target} does not exist.`, 404);
  checkFree(channelId, alias, target);
  if (resolveAlias(channelId, alias) === target) return { alias, target };
  if (aliasesOf(channelId, target).length >= MAX_ALIASES) {
    throw new CommandError(`!${target} already has ${MAX_ALIASES} aliases: remove one first.`);
  }
  db.prepare('INSERT INTO command_aliases (channel_id, alias, target) VALUES (?, ?, ?)').run(channelId, alias, target);
  return { alias, target };
}

// Removes one alias. Returns { alias, target }; throws (404) if it is no alias.
function removeAlias(channelId, rawAlias) {
  const alias = cleanAlias(rawAlias);
  const target = resolveAlias(channelId, alias);
  if (!target) throw new CommandError(`!${alias} is no alias.`, 404);
  db.prepare('DELETE FROM command_aliases WHERE channel_id = ? AND alias = ?').run(channelId, alias);
  return { alias, target };
}

const removeAliasesOf = (channelId, target) => db.prepare('DELETE FROM command_aliases WHERE channel_id = ? AND target = ?')
  .run(channelId, target);

module.exports = {
  MAX_ALIASES, aliasesOf, resolveAlias, setAliases, addAlias, removeAlias, removeAliasesOf,
};
