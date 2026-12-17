// The built-in commands: what they are, and their settings per channel (table
// builtin_commands). What they do in chat: ./chatCommands.js.
//
// Like custom commands, a streamer can turn them on or off and change their cooldown,
// who can use them and keywords, on /<username>/commands/<name>. But their text is
// fixed, and they cannot be added, renamed or removed: they come with the bot.
// Some settings make no sense for some commands; `editable` lists what can change.
//
// When a streamer turns a built-in off, a custom command with the same name (made
// before the built-in existed) is used instead.

const { db } = require('../db');
const { CommandError, checkCooldown, checkAllowed, checkKeywords } = require('./commandRules');

const ALL_SETTINGS = ['cooldown', 'allowed', 'keywords'];

// defaults: the settings until the streamer changes them.
// says: what the bot answers, as shown on the site.
const BUILT_IN_COMMANDS = [
  {
    name: 'ping', usage: '!ping',
    does: 'Checks if the bot is there.',
    says: 'Pong!',
    defaults: { cooldown: 0, allowed: ['everyone'], keywords: [] },
    editable: ALL_SETTINGS,
  },
  {
    name: 'commands', usage: '!commands',
    does: 'Links to the list of your commands.',
    says: '@viewer Commands for this channel: <link to your commands page>',
    defaults: { cooldown: 5, allowed: ['everyone'], keywords: [] },
    editable: ALL_SETTINGS,
  },
  {
    name: 'uptime', usage: '!uptime',
    does: 'How long you have been live.',
    says: 'YourName has been live for 2h 15m. (Offline: YourName is offline.)',
    defaults: { cooldown: 5, allowed: ['everyone'], keywords: [] },
    editable: ALL_SETTINGS,
  },
  {
    name: 'game', usage: '!game',
    does: 'The category you are streaming in.',
    says: 'YourName is playing Just Chatting.',
    defaults: { cooldown: 5, allowed: ['everyone'], keywords: [] },
    editable: ALL_SETTINGS,
  },
  {
    name: 'title', usage: '!title',
    does: 'The title of your stream.',
    says: 'Title: <your stream title>',
    defaults: { cooldown: 5, allowed: ['everyone'], keywords: [] },
    editable: ALL_SETTINGS,
  },
  {
    // Needs the bot to be a moderator: Twitch only tells moderators who follows.
    name: 'followage', usage: '!followage [name]',
    does: 'How long you (or someone else) have been following the channel.',
    says: 'Viewer has been following YourName for 1 year 2 months (since 3 March 2025).',
    defaults: { cooldown: 5, allowed: ['everyone'], keywords: [] },
    editable: ALL_SETTINGS,
  },
  {
    // No keywords: it needs a name after it.
    name: 'so', usage: '!so <name>',
    does: 'Shoutout: tells chat to check out another streamer.',
    says: 'Go check out OtherStreamer at twitch.tv/otherstreamer! They were last playing Minecraft.',
    defaults: { cooldown: 5, allowed: ['moderator'], keywords: [] },
    editable: ['cooldown', 'allowed'],
  },
  {
    // For the links filter (see ./moderation.js). No cooldown: mods may permit several viewers.
    name: 'permit', usage: '!permit <name>',
    does: 'Lets one viewer post links for 60 seconds, when the links filter is on.',
    says: '@mod viewer may post a link in the next 60 seconds.',
    defaults: { cooldown: 0, allowed: ['moderator'], keywords: [] },
    editable: ['allowed'],
  },
  {
    // Adding, changing and removing is always for moderators; `allowed` is who may show quotes.
    name: 'quote', usage: '!quote [number or word]',
    does: 'Shows a random quote, a numbered one, or one with a word in it. Moderators: !quote add|edit|remove.',
    says: '#12: "I meant to do that." [Minecraft, 3 March 2026]',
    defaults: { cooldown: 5, allowed: ['everyone'], keywords: [] },
    editable: ['cooldown', 'allowed'],
  },
  {
    // Always moderators only (and only on/off): otherwise viewers could change commands.
    name: 'command', usage: '!command add|edit|enable|disable|remove <name> [text]',
    does: 'Manage your custom commands from chat. Aliases: !command alias <alias> <name>, !command unalias <alias>.',
    says: '@mod Command !discord added.',
    defaults: { cooldown: 0, allowed: ['moderator'], keywords: [] },
    editable: [],
  },
  {
    name: 'regular', usage: '!regular add|remove <name>',
    does: 'Manage your regulars from chat.',
    says: '@mod someviewer is now a regular.',
    defaults: { cooldown: 0, allowed: ['moderator'], keywords: [] },
    editable: [],
  },
];

const BUILT_IN_NAMES = BUILT_IN_COMMANDS.map((command) => command.name);
const getBuiltin = (name) => BUILT_IN_COMMANDS.find((command) => command.name === name) || null;

// One built-in with this channel's settings:
// { name, usage, does, says, editable, enabled, cooldown, allowed, keywords, aliases, useCount }.
// A setting that cannot be edited always has its default.
function withSettings(command, row, channelId) {
  const { defaults, editable } = command;
  const pick = (setting, value) => (editable.includes(setting) && value !== null && value !== undefined ? value : defaults[setting]);
  return {
    name: command.name,
    usage: command.usage,
    does: command.does,
    says: command.says,
    editable,
    builtin: true,
    enabled: !row || row.enabled === 1,
    cooldown: pick('cooldown', row?.cooldown_seconds),
    allowed: pick('allowed', row?.allowed && JSON.parse(row.allowed)),
    keywords: pick('keywords', row?.keywords && JSON.parse(row.keywords)),
    // Other names (see ./aliasStore.js), asked directly: that file needs this one.
    aliases: db.prepare('SELECT alias FROM command_aliases WHERE channel_id = ? AND target = ? ORDER BY alias')
      .all(channelId, command.name).map((r) => r.alias),
    useCount: row?.use_count || 0,
  };
}

// A built-in name from the site or the API: "!Uptime" -> the uptime command.
// Throws (404) if there is no such built-in.
function findBuiltin(name) {
  const command = getBuiltin(String(name || '').replace(/^!/, '').toLowerCase());
  if (!command) throw new CommandError(`!${name} is not a built-in command.`, 404);
  return command;
}

const selectRow = (channelId, name) => db.prepare('SELECT * FROM builtin_commands WHERE channel_id = ? AND name = ?')
  .get(channelId, name);

// All built-ins with this channel's settings.
function listBuiltins(channelId) {
  const rows = new Map(db.prepare('SELECT * FROM builtin_commands WHERE channel_id = ?')
    .all(channelId).map((row) => [row.name, row]));
  return BUILT_IN_COMMANDS.map((command) => withSettings(command, rows.get(command.name), channelId));
}

// One built-in with this channel's settings. Throws (404) for an unknown name.
function getBuiltinSettings(channelId, name) {
  const command = findBuiltin(name);
  return withSettings(command, selectRow(channelId, command.name), channelId);
}

// Changes any of { enabled, cooldown, allowed, keywords }. The text cannot change, and
// a setting this command does not have gives an error. Everything is checked first.
function updateBuiltin(channelId, name, changes) {
  const command = findBuiltin(name);
  if (changes.response !== undefined) {
    throw new CommandError(`The text of !${command.name} is fixed: it is a built-in command.`);
  }
  const columns = {};
  if (changes.enabled !== undefined) columns.enabled = changes.enabled ? 1 : 0;
  for (const setting of ALL_SETTINGS) {
    if (changes[setting] === undefined) continue;
    if (!command.editable.includes(setting)) {
      throw new CommandError(`!${command.name} has no "${setting}" setting.`);
    }
  }
  if (changes.cooldown !== undefined) columns.cooldown_seconds = checkCooldown(changes.cooldown);
  if (changes.allowed !== undefined) columns.allowed = JSON.stringify(checkAllowed(changes.allowed));
  if (changes.keywords !== undefined) columns.keywords = JSON.stringify(checkKeywords(changes.keywords));
  if (Object.keys(columns).length === 0) {
    throw new CommandError(`Nothing to change: send enabled${command.editable.map((s) => `, ${s}`).join('')}.`);
  }

  // One row per channel and command, made on the first change. The column names come
  // from the code above, never from the request.
  db.prepare('INSERT OR IGNORE INTO builtin_commands (channel_id, name, enabled) VALUES (?, ?, 1)')
    .run(channelId, command.name);
  const sets = Object.keys(columns).map((column) => `${column} = @${column}`).join(', ');
  db.prepare(`UPDATE builtin_commands SET ${sets} WHERE channel_id = @channelId AND name = @name`)
    .run({ ...columns, channelId, name: command.name });
  return getBuiltinSettings(channelId, command.name);
}

const setBuiltinEnabled = (channelId, name, enabled) => updateBuiltin(channelId, name, { enabled });
const isBuiltinEnabled = (channelId, name) => getBuiltinSettings(channelId, name).enabled;

// Counts one use.
function recordBuiltinUse(channelId, name) {
  db.prepare('INSERT OR IGNORE INTO builtin_commands (channel_id, name, enabled) VALUES (?, ?, 1)').run(channelId, name);
  db.prepare('UPDATE builtin_commands SET use_count = use_count + 1 WHERE channel_id = ? AND name = ?').run(channelId, name);
}

module.exports = {
  BUILT_IN_NAMES,
  getBuiltin,
  listBuiltins,
  getBuiltinSettings,
  updateBuiltin,
  setBuiltinEnabled,
  isBuiltinEnabled,
  recordBuiltinUse,
};
