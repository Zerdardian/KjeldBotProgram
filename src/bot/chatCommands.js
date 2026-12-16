// What the bot does with chat messages that start with "!".
//
//   !ping                              built in: answers Pong!
//   !commands                          built in: links to the channel's commands page
//   !command add <name> <text>         broadcaster and moderators: manage custom commands
//   !command edit <name> <text>
//   !command enable <name>
//   !command disable <name>
//   !command remove <name>
//   !<name>                            anyone: the bot says the command's text
//
// In a command's text, {user}, {channel} and {count} are filled in when it is used.

const store = require('./commandStore');

const COOLDOWN_MS = 5000; // A command answers at most once per 5 seconds per channel.
const lastUsed = new Map(); // "channelId:name" -> time it was last used

const USAGE = 'Usage: !command add|edit <name> <text>, or !command enable|disable|remove <name>';

// The website's address, for links in chat. PUBLIC_URL in .env once the site is online.
function publicUrl() {
  const url = process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 3000}`;
  return url.replace(/\/+$/, ''); // No "/" at the end: we add our own.
}

// True if this command was used in this channel less than COOLDOWN_MS ago.
// Otherwise remembers this use and returns false.
function onCooldown(channelId, name) {
  const key = `${channelId}:${name}`;
  if (Date.now() - (lastUsed.get(key) || 0) < COOLDOWN_MS) return true;
  lastUsed.set(key, Date.now());
  return false;
}

// Broadcaster and moderators may manage commands. Twitch sends their badges with every message.
function canManage(event) {
  return (event.badges || []).some((badge) => ['broadcaster', 'moderator'].includes(badge.set_id));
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
  if (!text.startsWith('!')) return;

  const trigger = text.slice(1).split(/\s+/)[0].toLowerCase();
  const channelId = event.broadcaster_user_id;

  if (trigger === 'ping') return say('Pong!');
  if (trigger === 'commands') {
    if (onCooldown(channelId, 'commands')) return;
    return say(`@${event.chatter_user_name} Commands for this channel: `
      + `${publicUrl()}/${event.broadcaster_user_login}/commands`);
  }
  if (trigger === 'command') {
    if (!canManage(event)) return; // Viewers: ignored, so they cannot spam errors.
    return say(`@${event.chatter_user_name} ${manageCommand(event, text)}`);
  }

  // A custom command?
  const command = store.getCommand(channelId, trigger);
  if (!command || !command.enabled) return;

  if (onCooldown(channelId, command.name)) return;

  const count = store.recordUse(channelId, command.name);
  return say(fillVariables(command.response, {
    user: event.chatter_user_name,
    channel: event.broadcaster_user_name,
    count,
  }));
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

module.exports = { handleChatMessage, fillVariables };
