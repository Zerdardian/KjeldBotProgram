// What the bot does with chat messages.
//
//   !ping                              built in: answers Pong!
//   !commands                          built in: links to the channel's commands page
//   !uptime                            built in: how long the stream has been live
//   !game                              built in: the channel's game (category)
//   !title                             built in: the stream title
//   !followage [name]                  built in: how long you (or name) follow the channel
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
// !uptime, !game, !title and !followage only answer when the channel has no custom
// command with that name: a streamer can make their own version.
//
// In a command's text these variables are filled in when it is used (see VARIABLES):
//   {user} {touser} {channel} {count} {random} {random:1-6} {random:a|b|c}
//   {uptime} {game} {title} {followage}

const store = require('./commandStore');
const regulars = require('./regularStore');
const { StreamInfoError, formatUptime, formatAge, formatDate } = require('./streamInfo');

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

// {random}: a number from 1 to 100. {random:5-10}: from 5 to 10. {random:heads|tails}:
// one of the choices. Anything else after ":" stays as it is.
function randomValue(arg) {
  if (arg === undefined) return String(1 + Math.floor(Math.random() * 100));
  const range = arg.match(/^\s*(-?\d+)\s*-\s*(-?\d+)\s*$/);
  if (range) {
    const [low, high] = [Number(range[1]), Number(range[2])].sort((a, b) => a - b);
    return String(low + Math.floor(Math.random() * (high - low + 1)));
  }
  const choices = arg.split('|').map((choice) => choice.trim()).filter(Boolean);
  return choices.length > 1 ? choices[Math.floor(Math.random() * choices.length)] : undefined;
}

// Fills in {name} and {name:argument}. values: { name: text, or function(argument) }.
// {random} always works. Unknown {words} stay as they are.
function fillVariables(text, values) {
  return text.replace(/\{(\w+)(?::([^{}]*))?\}/g, (match, rawKey, arg) => {
    const key = rawKey.toLowerCase();
    let value = key === 'random' ? randomValue(arg) : values[key];
    if (typeof value === 'function') value = value(arg);
    return value === undefined || value === null ? match : String(value);
  });
}

// The first word after the command, without "@": "!hug @Kjeld" -> "Kjeld". null if none.
function firstArgument(text) {
  const word = text.trim().split(/\s+/)[1];
  const clean = word ? word.replace(/^@/, '') : '';
  return clean || null;
}

// The variables that need Twitch (see ./streamInfo.js). info: null in tests without
// Twitch; then they say "unknown". Only asked when the text uses them.
const TWITCH_VARIABLES = ['uptime', 'game', 'title', 'followage'];

async function twitchValues(event, text, info) {
  const used = TWITCH_VARIABLES.filter((name) => new RegExp(`\\{${name}\\}`, 'i').test(text));
  const values = {};
  const channelId = event.broadcaster_user_id;
  for (const name of used) {
    try {
      if (!info) throw new Error('No Twitch connection');
      if (name === 'uptime') {
        const since = await info.liveSince(channelId);
        values.uptime = since ? formatUptime(since) : 'offline';
      } else if (name === 'game' || name === 'title') {
        values[name] = (await info.channel(channelId))[name] || 'none';
      } else if (name === 'followage') {
        const since = await info.followedAt(channelId, event.chatter_user_id);
        values.followage = since ? formatAge(since) : 'not following';
      }
    } catch (err) {
      if (!(err instanceof StreamInfoError) && info) console.error(`Bot: {${name}} failed:`, err.message);
      values[name] = 'unknown';
    }
  }
  return values;
}

// event: Twitch's channel.chat.message event. say(text): sends a message in that channel.
// info: channel information from Twitch (see ./streamInfo.js), for !uptime and the like.
async function handleChatMessage(event, say, info = null) {
  const text = event.message.text.trim();
  const channelId = event.broadcaster_user_id;
  if (!text.startsWith('!')) return handleKeywords(event, text, say, info);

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

  // A custom command? It wins over a built-in one with the same name (!uptime etc.).
  const command = store.getCommand(channelId, trigger);
  if (command) {
    if (command.enabled) await runCommand(event, command, say, info, firstArgument(text));
    return;
  }

  const builtIn = BUILT_INS[trigger];
  if (builtIn) {
    if (onCooldown(channelId, trigger, BUILT_IN_COOLDOWN_MS)) return;
    if (!info) return; // No Twitch connection (tests).
    try {
      await say(await builtIn(event, info, firstArgument(text)));
    } catch (err) {
      if (err instanceof StreamInfoError) return say(`@${event.chatter_user_name} ${err.message}`);
      console.error(`Bot: !${trigger} failed:`, err.message);
      return say(`@${event.chatter_user_name} I could not ask Twitch right now, try again later.`);
    }
  }
}

// Built-in commands that ask Twitch. Each returns the reply. arg: the first word after
// the command, or null.
const BUILT_INS = {
  async uptime(event, info) {
    const since = await info.liveSince(event.broadcaster_user_id);
    return since
      ? `${event.broadcaster_user_name} has been live for ${formatUptime(since)}.`
      : `${event.broadcaster_user_name} is offline.`;
  },

  async game(event, info) {
    const { game } = await info.channel(event.broadcaster_user_id);
    return game
      ? `${event.broadcaster_user_name} is playing ${game}.`
      : `${event.broadcaster_user_name} has no game set.`;
  },

  async title(event, info) {
    const { title } = await info.channel(event.broadcaster_user_id);
    return title ? `Title: ${title}` : `${event.broadcaster_user_name} has no title set.`;
  },

  // !followage: yourself. !followage <name>: someone else.
  async followage(event, info, arg) {
    const channel = event.broadcaster_user_name;
    let who = { id: event.chatter_user_id, login: event.chatter_user_login, displayName: event.chatter_user_name };
    if (arg && arg.toLowerCase() !== event.chatter_user_login) {
      if (!/^[a-zA-Z0-9_]{3,25}$/.test(arg)) return `@${event.chatter_user_name} "${arg.slice(0, 25)}" is not a Twitch name.`;
      who = await info.user(arg);
      if (!who) return `@${event.chatter_user_name} There is no Twitch account called ${arg}.`;
    }
    if (who.id === event.broadcaster_user_id) return `@${event.chatter_user_name} ${channel} is the streamer!`;
    const since = await info.followedAt(event.broadcaster_user_id, who.id);
    return since
      ? `${who.displayName} has been following ${channel} for ${formatAge(since)} (since ${formatDate(since)}).`
      : `${who.displayName} is not following ${channel}.`;
  },
};

// A message without "!": the first command (by name) with a keyword in it answers.
async function handleKeywords(event, text, say, info) {
  const command = store.listCommands(event.broadcaster_user_id).find((c) => c.enabled
    && c.keywords.some((keyword) => containsKeyword(text, keyword)));
  if (command) await runCommand(event, command, say, info, null);
}

// Answers with a custom command, if this chatter may use it and it is not on cooldown.
// target: the first word after the command (for {touser}), or null.
async function runCommand(event, command, say, info, target) {
  const channelId = event.broadcaster_user_id;
  if (!canUse(event, command)) return;
  if (onCooldown(channelId, command.name, command.cooldown * 1000)) return;

  const count = store.recordUse(channelId, command.name);
  await say(fillVariables(command.response, {
    user: event.chatter_user_name,
    touser: target || event.chatter_user_name,
    channel: event.broadcaster_user_name,
    count,
    ...await twitchValues(event, command.response, info),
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

module.exports = { handleChatMessage, fillVariables, containsKeyword, BUILT_IN_NAMES: Object.keys(BUILT_INS) };
