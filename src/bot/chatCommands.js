// What the bot does with chat messages.
//
// Built-in commands (list, texts and default settings: ./builtinCommands.js; per
// channel they can be turned off, and get their own cooldown, who and keywords):
//   !ping, !commands, !uptime, !game, !title      everyone (by default)
//   !so <name>                                    moderators (by default): shoutout
//   !command add|edit|enable|disable|remove ...   always broadcaster and moderators
//   !regular add|remove <name>                    always broadcaster and moderators
//
// Custom commands:
//   !<name>                            the bot says the command's text, if the chatter
//                                      may use it (see allowed in ./commandStore.js)
//   a message with a keyword           the same, for commands with keywords (no "!")
//
// In a command's text, {user}, {channel} and {count} are filled in when it is used.

const store = require('./commandStore');
const regulars = require('./regularStore');
const builtins = require('./builtinCommands');
const twitch = require('../twitch');

const lastUsed = new Map(); // "channelId:name" -> time it was last used

const USAGE = 'Usage: !command add|edit <name> <text>, or !command enable|disable|remove <name>';
const REGULAR_USAGE = 'Usage: !regular add|remove <name>';

// The website's address, for links in chat. PUBLIC_URL in .env once the site is online.
function publicUrl() {
  const url = process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 3000}`;
  return url.replace(/\/+$/, ''); // No "/" at the end: we add our own.
}

// True if this command was used in this channel less than `ms` ago.
// Otherwise remembers this use and returns false.
function onCooldown(channelId, name, ms) {
  const key = `${channelId}:${name}`;
  if (Date.now() - (lastUsed.get(key) || 0) < ms) return true;
  lastUsed.set(key, Date.now());
  return false;
}

// Twitch sends the chatter's badges with every message: broadcaster, moderator, vip,
// subscriber (founder: one of the first subscribers, counts as subscriber too).
const hasBadge = (event, ...names) => (event.badges || []).some((badge) => names.includes(badge.set_id));

// May this chatter use this command? See allowed in ./commandStore.js.
function canUse(event, command) {
  if (command.allowed.includes('everyone') || hasBadge(event, 'broadcaster')) return true;
  return command.allowed.some((group) => {
    if (group === 'moderator') return hasBadge(event, 'moderator');
    if (group === 'vip') return hasBadge(event, 'vip');
    if (group === 'subscriber') return hasBadge(event, 'subscriber', 'founder');
    if (group === 'regular') return regulars.isRegular(event.broadcaster_user_id, event.chatter_user_login);
    return false;
  });
}

// True if `keyword` is in `text` as a whole word (or words): "discord" is found in
// "what's your Discord?", but not in "discordant".
function containsKeyword(text, keyword) {
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'iu').test(text);
}

// Fills in {user}, {channel} and {count}. Unknown {words} stay as they are.
function fillVariables(text, values) {
  return text.replace(/\{(\w+)\}/g, (match, key) => {
    const value = values[key.toLowerCase()];
    return value === undefined ? match : String(value);
  });
}

// event: Twitch's channel.chat.message event. say(text): sends a message in that channel.
async function handleChatMessage(event, say) {
  const text = event.message.text.trim();
  const channelId = event.broadcaster_user_id;
  if (!text.startsWith('!')) return handleKeywords(event, text, say);

  const [first, ...args] = text.slice(1).split(/\s+/);
  const trigger = first.toLowerCase();

  // A built-in command that is on in this channel?
  if (builtins.getBuiltin(trigger)) {
    const builtin = builtins.getBuiltinSettings(channelId, trigger);
    if (builtin.enabled) return runBuiltin(event, builtin, { text, args }, say);
  }

  // A custom command? (Also when a built-in with this name is turned off.)
  const command = store.getCommand(channelId, trigger);
  if (command && command.enabled) await runCommand(event, command, say);
}

// Answers with a built-in, if this chatter may use it and it is not on cooldown.
// builtin: from builtins.getBuiltinSettings(), so with this channel's settings.
async function runBuiltin(event, builtin, input, say) {
  const channelId = event.broadcaster_user_id;
  if (!canUse(event, builtin)) return; // Not allowed: ignored, so nobody can spam errors.
  // "builtin:" so a custom command with the same name has its own cooldown.
  if (onCooldown(channelId, `builtin:${builtin.name}`, builtin.cooldown * 1000)) return;
  builtins.recordBuiltinUse(channelId, builtin.name);
  const reply = await BUILT_IN_HANDLERS[builtin.name](event, input);
  if (reply) await say(reply);
}

// "2h 15m", "3d 4h 5m", "less than a minute".
function formatDuration(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return 'less than a minute';
  const parts = [[Math.floor(minutes / 1440), 'd'], [Math.floor(minutes / 60) % 24, 'h'], [minutes % 60, 'm']];
  return parts.filter(([n]) => n > 0).map(([n, unit]) => `${n}${unit}`).join(' ');
}

// What each built-in answers. Returns the reply, or nothing to stay quiet.
// The texts here are fixed on purpose: streamers can change the settings of a built-in
// (on/off, cooldown, who, keywords), not what it says.
const BUILT_IN_HANDLERS = {
  ping: () => 'Pong!',

  commands: (event) => `@${event.chatter_user_name} Commands for this channel: `
    + `${publicUrl()}/${event.broadcaster_user_login}/commands`,

  uptime: async (event) => {
    const stream = await twitch.getStream(event.broadcaster_user_id);
    if (!stream) return `${event.broadcaster_user_name} is offline.`;
    return `${event.broadcaster_user_name} has been live for ${formatDuration(Date.now() - Date.parse(stream.startedAt))}.`;
  },

  game: async (event) => {
    const info = await twitch.getChannelInfo(event.broadcaster_user_id);
    if (!info?.gameName) return `${event.broadcaster_user_name} has no category set.`;
    return `${event.broadcaster_user_name} is playing ${info.gameName}.`;
  },

  title: async (event) => {
    const info = await twitch.getChannelInfo(event.broadcaster_user_id);
    return info?.title ? `Title: ${info.title}` : `${event.broadcaster_user_name} has no title set.`;
  },

  so: async (event, { args }) => {
    const login = (args[0] || '').replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9_]{3,25}$/.test(login)) return `@${event.chatter_user_name} Usage: !so <name>`;
    const user = await twitch.getUserByLogin(login);
    if (!user) return `@${event.chatter_user_name} I cannot find a Twitch account called ${login}.`;
    const info = await twitch.getChannelInfo(user.id);
    const playing = info?.gameName ? ` They were last playing ${info.gameName}.` : '';
    return `Go check out ${user.displayName} at twitch.tv/${user.login}!${playing}`;
  },

  command: (event, { text }) => `@${event.chatter_user_name} ${manageCommand(event, text)}`,

  regular: (event, { text }) => `@${event.chatter_user_name} ${manageRegular(event, text)}`,
};

// A message without "!": the first command with a keyword in it answers. Custom
// commands first (by name), then built-ins.
async function handleKeywords(event, text, say) {
  const channelId = event.broadcaster_user_id;
  const matches = (c) => c.enabled && c.keywords.some((keyword) => containsKeyword(text, keyword));

  const command = store.listCommands(channelId).find(matches);
  if (command) return runCommand(event, command, say);
  const builtin = builtins.listBuiltins(channelId).find(matches);
  if (builtin) await runBuiltin(event, builtin, { text, args: [] }, say);
}

// Answers with a custom command, if this chatter may use it and it is not on cooldown.
async function runCommand(event, command, say) {
  const channelId = event.broadcaster_user_id;
  if (!canUse(event, command)) return;
  if (onCooldown(channelId, command.name, command.cooldown * 1000)) return;

  const count = store.recordUse(channelId, command.name);
  await say(fillVariables(command.response, {
    user: event.chatter_user_name,
    channel: event.broadcaster_user_name,
    count,
  }));
}

// Runs "!regular add|remove <name>" and returns the reply for chat.
function manageRegular(event, text) {
  const match = text.match(/^!regular\s+(\S+)\s+(\S+)\s*$/i);
  if (!match) return REGULAR_USAGE;
  const [, action, login] = match;
  const channelId = event.broadcaster_user_id;
  try {
    switch (action.toLowerCase()) {
      case 'add':
        return `${regulars.addRegular(channelId, login, event.chatter_user_login)} is now a regular.`;
      case 'remove':
      case 'delete':
        return `${regulars.removeRegular(channelId, login)} is no longer a regular.`;
      default:
        return REGULAR_USAGE;
    }
  } catch (err) {
    if (err instanceof store.CommandError) return err.message;
    console.error('Bot: !regular failed:', err);
    return 'Something went wrong, try again later.';
  }
}

// Runs "!command <action> <name> [text]" and returns the reply for chat.
function manageCommand(event, text) {
  // !command <action> <name> <rest of the message, spaces kept>
  const match = text.match(/^!command\s+(\S+)\s+(\S+)\s*([\s\S]*)$/i);
  if (!match) return USAGE;
  const [, action, rawName, response] = match;
  const channelId = event.broadcaster_user_id;

  try {
    const name = store.normalizeName(rawName);
    // Built-ins come with the bot: they cannot be added, edited or removed here.
    if (builtins.getBuiltin(name)) {
      return `!${name} is a built-in command: change its settings on the commands page.`;
    }
    switch (action.toLowerCase()) {
      case 'add':
        store.addCommand(channelId, name, response, event.chatter_user_login);
        return `Command !${name} added.`;
      case 'edit':
        store.editCommand(channelId, name, response);
        return `Command !${name} changed.`;
      case 'enable':
        store.setEnabled(channelId, name, true);
        return `Command !${name} is on.`;
      case 'disable':
        store.setEnabled(channelId, name, false);
        return `Command !${name} is off.`;
      case 'remove':
      case 'delete':
        store.removeCommand(channelId, name);
        return `Command !${name} removed.`;
      default:
        return USAGE;
    }
  } catch (err) {
    if (err instanceof store.CommandError) return err.message;
    console.error('Bot: !command failed:', err);
    return 'Something went wrong, try again later.';
  }
}

module.exports = { handleChatMessage, fillVariables, containsKeyword, formatDuration };
