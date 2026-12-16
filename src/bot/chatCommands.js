// What the bot does with chat messages.
//
//   !ping                              built in: answers Pong!
//   !commands                          built in: links to the channel's commands page
//   !command add <name> <text>         broadcaster and moderators: manage custom commands
//   !command edit <name> <text>
//   !command enable <name>
//   !command disable <name>
//   !command remove <name>
//   !regular add|remove <name>         broadcaster and moderators: manage the regulars
//   !<name>                            the bot says the command's text, if the chatter
//                                      may use it (see allowed in ./commandStore.js)
//   a message with a keyword           the same, for commands with keywords (no "!")
//
// In a command's text, {user}, {channel} and {count} are filled in when it is used.

const store = require('./commandStore');
const regulars = require('./regularStore');

const BUILT_IN_COOLDOWN_MS = 5000; // !commands answers at most once per 5 seconds per channel.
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

// Broadcaster and moderators may manage commands and regulars.
const canManage = (event) => hasBadge(event, 'broadcaster', 'moderator');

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

  const trigger = text.slice(1).split(/\s+/)[0].toLowerCase();

  if (trigger === 'ping') return say('Pong!');
  if (trigger === 'commands') {
    if (onCooldown(channelId, 'commands', BUILT_IN_COOLDOWN_MS)) return;
    return say(`@${event.chatter_user_name} Commands for this channel: `
      + `${publicUrl()}/${event.broadcaster_user_login}/commands`);
  }
  // Viewers: ignored, so they cannot spam errors.
  if (trigger === 'command') {
    if (!canManage(event)) return;
    return say(`@${event.chatter_user_name} ${manageCommand(event, text)}`);
  }
  if (trigger === 'regular') {
    if (!canManage(event)) return;
    return say(`@${event.chatter_user_name} ${manageRegular(event, text)}`);
  }

  // A custom command?
  const command = store.getCommand(channelId, trigger);
  if (command && command.enabled) await runCommand(event, command, say);
}

// A message without "!": the first command (by name) with a keyword in it answers.
async function handleKeywords(event, text, say) {
  const command = store.listCommands(event.broadcaster_user_id).find((c) => c.enabled
    && c.keywords.some((keyword) => containsKeyword(text, keyword)));
  if (command) await runCommand(event, command, say);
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

module.exports = { handleChatMessage, fillVariables, containsKeyword };
