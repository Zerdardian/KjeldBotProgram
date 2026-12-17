// What the bot does with chat messages.
//
// Built-in commands (list, texts and default settings: ./builtinCommands.js; per
// channel they can be turned off, and get their own cooldown, who and keywords):
//   !ping, !commands, !uptime, !game, !title      everyone (by default)
//   !followage [name]                             everyone (by default): how long you
//                                                 (or name) follow the channel
//   !so <name>                                    moderators (by default): shoutout
//   !command add|edit|enable|disable|remove ...   always broadcaster and moderators
//   !regular add|remove <name>                    always broadcaster and moderators
//
// Custom commands:
//   !<name>                            the bot says the command's text, if the chatter
//                                      may use it (see allowed in ./commandStore.js)
//   a message with a keyword           the same, for commands with keywords (no "!")
//
// Counters (./counterStore.js): !<counter> shows it; !<counter> +1|-1|=5|reset changes it.
// Quotes (./quoteStore.js): the built-in !quote.
//
// In a command's text these variables are filled in when it is used (see fillVariables,
// localValues and twitchValue below; the list for streamers is on the command page):
//   {user} {touser} {channel} {count} {random} {random:1-6} {random:a|b|c}
//   {args} {1}..{9} {subage} {time} {date} {countdown:2026-12-31 20:00}
//   {counter:name} {countup:name} {quote}
//   {uptime} {game} {game:name} {title} {followage} {followers} {viewers} {accountage}
//   {schedule} {lastclip} {lastvod} {lastfollower} {lastsub} {lastraider}
//   with the streamer's permission: {chatters} {randomchatter} {subs} {subtier} {goal}
//   {hypetrain} {topbits}

const store = require('./commandStore');
const { containsKeyword } = require('./commandRules');
const regulars = require('./regularStore');
const builtins = require('./builtinCommands');
const channelStore = require('./channelStore');
const counters = require('./counterStore');
const aliases = require('./aliasStore');
const quotes = require('./quoteStore');
const moderation = require('./moderation');
const { StreamInfoError, formatUptime, formatAge, formatDate } = require('./streamInfo');
const {
  formatClock, formatDay, parseLocal, formatCountdown,
} = require('./timeText');

const lastUsed = new Map(); // "channelId:name" -> time it was last used

const USAGE = 'Usage: !command add|edit <name> <text>, !command enable|disable|remove <name>, '
  + 'or !command alias <alias> <name> / !command unalias <alias>';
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
// Twitch; then they say "unknown". Only asked when the text uses them. Some need the
// streamer's permission (see src/streamerTokens.js): without it they say "unknown" too.
const TWITCH_VARIABLES = [
  'uptime', 'game', 'title', 'followage', 'followers', 'viewers', 'accountage', 'schedule', 'lastclip',
  'lastvod', 'lastfollower', 'lastsub', 'lastraider', 'chatters', 'randomchatter', 'subs', 'subtier',
  'goal', 'hypetrain', 'topbits',
];

const TIERS = { 1000: 'Tier 1', 2000: 'Tier 2', 3000: 'Tier 3' };
// What a creator goal counts, by Twitch's goal type.
const GOAL_UNITS = {
  follower: 'followers',
  subscription: 'sub points',
  subscription_count: 'subs',
  new_subscription: 'new sub points',
  new_subscription_count: 'new subs',
  new_bit: 'bits',
  new_cheerer: 'cheerers',
};
const pick = (list) => list[Math.floor(Math.random() * list.length)];

// True if the text has {name} or {name:...}.
const usesVariable = (text, name) => new RegExp(`\\{${name}(?::[^{}]*)?\\}`, 'i').test(text);

const timeZoneOf = (channelId) => channelStore.getChannel(channelId)?.timezone || '';

// One variable's text. Throws when Twitch could not tell.
async function twitchValue(name, event, info) {
  const channelId = event.broadcaster_user_id;
  switch (name) {
    case 'uptime': {
      const since = await info.liveSince(channelId);
      return since ? formatUptime(since) : 'offline';
    }
    case 'game':
    case 'title':
      return (await info.channel(channelId))[name] || 'none';
    case 'followage': {
      const since = await info.followedAt(channelId, event.chatter_user_id);
      return since ? formatAge(since) : 'not following';
    }
    case 'followers':
      return String(await info.followers(channelId));
    case 'viewers': {
      const viewers = await info.viewers(channelId);
      return viewers === null ? 'offline' : String(viewers);
    }
    case 'accountage': {
      const user = await info.userById(event.chatter_user_id);
      return user ? formatAge(user.createdAt) : 'unknown';
    }
    case 'schedule': {
      const next = await info.schedule(channelId);
      if (!next) return 'nothing planned';
      const zone = timeZoneOf(channelId);
      return `${formatDay(next.start, zone)} at ${formatClock(next.start, zone)}${next.title ? `: ${next.title}` : ''}`;
    }
    case 'lastclip':
      return (await info.lastClip(channelId)) || 'no clips yet';
    case 'lastvod':
      return (await info.lastVod(channelId)) || 'no broadcasts yet';
    case 'lastfollower':
      return info.lastEvent(channelId, ['follow']) || 'nobody yet';
    case 'lastsub':
      return info.lastEvent(channelId, ['sub', 'resub', 'giftsub', 'communitygift']) || 'nobody yet';
    case 'lastraider':
      return info.lastEvent(channelId, ['raid']) || 'nobody yet';
    case 'chatters':
      return String((await info.chatters(channelId)).total);
    case 'randomchatter': {
      const { names } = await info.chatters(channelId);
      return names.length ? pick(names) : 'nobody';
    }
    case 'subs':
      return String(await info.subs(channelId));
    case 'subtier': {
      const tier = await info.subTier(channelId, event.chatter_user_id);
      return tier ? TIERS[tier] || 'Tier 1' : 'not subscribed';
    }
    case 'goal': {
      const [goal] = await info.goals(channelId);
      if (!goal) return 'no goal right now';
      const unit = GOAL_UNITS[goal.type] ? ` ${GOAL_UNITS[goal.type]}` : '';
      return `${goal.current_amount}/${goal.target_amount}${unit}${goal.description ? ` (${goal.description})` : ''}`;
    }
    case 'hypetrain': {
      const train = await info.hypeTrain(channelId);
      if (!train) return 'no hype train right now';
      const percent = train.goal ? Math.floor((train.progress / train.goal) * 100) : 0;
      return `level ${train.level} (${percent}%)`;
    }
    case 'topbits': {
      const top = await info.topBits(channelId);
      return top.length ? top.map((entry) => `${entry.rank}. ${entry.user_name} (${entry.score})`).join(', ') : 'no cheers yet';
    }
    default:
      return undefined;
  }
}

async function twitchValues(event, text, info) {
  const values = {};
  const fail = (name, err) => {
    if (!(err instanceof StreamInfoError) && info) console.error(`Bot: {${name}} failed:`, err.message);
    return 'unknown';
  };
  for (const name of TWITCH_VARIABLES.filter((n) => usesVariable(text, n))) {
    try {
      if (!info) throw new Error('No Twitch connection');
      values[name] = await twitchValue(name, event, info);
    } catch (err) {
      values[name] = fail(name, err);
    }
  }

  // {game:name}: what another channel plays (or last played).
  const otherGames = {};
  for (const [, arg] of text.matchAll(/\{game:([^{}]*)\}/gi)) {
    const login = arg.trim().replace(/^@/, '').toLowerCase();
    if (!login || login in otherGames) continue;
    try {
      if (!info) throw new Error('No Twitch connection');
      const user = await info.user(login);
      otherGames[login] = user ? (await info.channel(user.id)).game || 'none' : 'unknown';
    } catch (err) {
      otherGames[login] = fail('game', err);
    }
  }
  if (Object.keys(otherGames).length) {
    const own = values.game;
    values.game = (arg) => (arg ? otherGames[arg.trim().replace(/^@/, '').toLowerCase()] : own);
  }
  return values;
}

// What the chatter typed after the command: {1}..{9}, {args} and {touser}. Filled in
// before the other variables, so they can be used inside one: {game:{1}}. Without { and },
// so a viewer cannot type variables into the bot's answer.
//   words: the words after the command, e.g. ['@friend', '5'].
function wordValues(words, touser) {
  const clean = words.map((word) => word.replace(/[{}]/g, ''));
  const values = { args: clean.join(' '), touser: String(touser).replace(/[{}]/g, '') };
  for (let i = 1; i <= 9; i += 1) values[i] = clean[i - 1] || '';
  return values;
}

// Variables that need no Twitch API: the sub badge, and the time in the streamer's
// time zone.
function localValues(event, now = new Date()) {
  const channelId = event.broadcaster_user_id;
  const zone = timeZoneOf(channelId);
  // {counter:deaths} shows a counter, {countup:deaths} adds 1 first. Unknown: left as it is.
  const counterValue = (arg, add) => {
    const name = String(arg || '').trim().toLowerCase();
    if (!counters.getCounter(channelId, name)) return undefined;
    return (add ? counters.addToCounter(channelId, name, 1) : counters.getCounter(channelId, name)).value;
  };
  const values = {
    counter: (arg) => counterValue(arg, false),
    countup: (arg) => counterValue(arg, true),
    quote: () => {
      const quote = quotes.randomQuote(channelId);
      return quote ? quotes.formatQuote(quote) : 'no quotes yet';
    },
    time: formatClock(now, zone),
    date: formatDay(now, zone),
    countdown: (arg) => {
      const target = parseLocal(arg, zone);
      if (!target) return undefined; // Not a date: leave it as it is.
      return formatCountdown(target, now) || 'it already started';
    },
  };
  // The subscriber (or founder) badge says how many months someone is subscribed.
  const badge = (event.badges || []).find((b) => b.set_id === 'subscriber' || b.set_id === 'founder');
  values.subage = badge ? `${badge.info || 1} ${Number(badge.info || 1) === 1 ? 'month' : 'months'}` : 'not subscribed';
  return values;
}

// event: Twitch's channel.chat.message event. say(text): sends a message in that channel.
// info: channel information from Twitch (see ./streamInfo.js), for !uptime and the like;
// null in tests without Twitch.
async function handleChatMessage(event, say, info = null) {
  const text = event.message.text.trim();
  const channelId = event.broadcaster_user_id;
  if (!text.startsWith('!')) return handleKeywords(event, text, say, info);

  const [first, ...args] = text.slice(1).split(/\s+/);
  // An alias (!dc) does what its command (!discord) does: see ./aliasStore.js.
  const trigger = aliases.resolveAlias(channelId, first.toLowerCase()) || first.toLowerCase();

  // A built-in command that is on in this channel?
  if (builtins.getBuiltin(trigger)) {
    const builtin = builtins.getBuiltinSettings(channelId, trigger);
    if (builtin.enabled) return runBuiltin(event, builtin, { text, args, info }, say);
  }

  // A custom command? (Also when a built-in with this name is turned off.)
  const command = store.getCommand(channelId, trigger);
  if (command && command.enabled) return runCommand(event, command, say, info, firstArgument(text));

  // A counter?
  const counter = counters.getCounter(channelId, trigger);
  if (counter) await runCounter(event, counter, args, say);
}

// What can follow a counter's name to change it: +, -, +5, -3, =10, reset.
const QUOTE_ACTIONS = ['add', 'edit', 'remove', 'delete']; // !quote add|edit|remove ...
const COUNTER_CHANGE = /^(?:([+-])(\d{0,9})|=(-?\d{1,10})|(reset))$/i;
const COUNTER_VIEW_COOLDOWN_MS = 5000;

// !deaths shows the counter; !deaths +1 (and the like) changes it, for those in
// `allowed` and the streamer. A change always answers; showing has a short cooldown.
async function runCounter(event, counter, args, say) {
  const channelId = event.broadcaster_user_id;
  const change = (args[0] || '').match(COUNTER_CHANGE);
  let current = counter;
  if (change) {
    if (!canUse(event, counter)) return;
    const [, sign, amount, setTo, reset] = change;
    if (reset) current = counters.updateCounter(channelId, counter.name, { value: 0 });
    else if (setTo !== undefined) current = counters.updateCounter(channelId, counter.name, { value: Number(setTo) });
    else current = counters.addToCounter(channelId, counter.name, (sign === '-' ? -1 : 1) * Number(amount || 1));
  } else if (onCooldown(channelId, `counter:${counter.name}`, COUNTER_VIEW_COOLDOWN_MS)) {
    return;
  }
  await say(fillVariables(current.response, {
    ...localValues(event),
    value: current.value,
    name: current.name,
    user: event.chatter_user_name,
    channel: event.broadcaster_user_name,
  }));
}

// Answers with a built-in, if this chatter may use it and it is not on cooldown.
// builtin: from builtins.getBuiltinSettings(), so with this channel's settings.
async function runBuiltin(event, builtin, input, say) {
  const channelId = event.broadcaster_user_id;
  if (!canUse(event, builtin)) return; // Not allowed: ignored, so nobody can spam errors.
  // "builtin:" so a custom command with the same name has its own cooldown. Moderators
  // changing quotes (!quote add ...) do not wait for it, and do not start it.
  const managingQuotes = builtin.name === 'quote' && QUOTE_ACTIONS.includes((input.args[0] || '').toLowerCase());
  if (!managingQuotes && onCooldown(channelId, `builtin:${builtin.name}`, builtin.cooldown * 1000)) return;
  builtins.recordBuiltinUse(channelId, builtin.name);
  let reply;
  try {
    reply = await BUILT_IN_HANDLERS[builtin.name](event, input);
  } catch (err) {
    // StreamInfoError: Twitch refused, with a message for chat (e.g. not a moderator).
    if (err instanceof StreamInfoError) reply = `@${event.chatter_user_name} ${err.message}`;
    else {
      console.error(`Bot: !${builtin.name} failed:`, err.message);
      reply = `@${event.chatter_user_name} I could not ask Twitch right now, try again later.`;
    }
  }
  if (reply) await say(reply);
}

// What each built-in answers. Returns the reply, or nothing to stay quiet.
// The texts here are fixed on purpose: streamers can change the settings of a built-in
// (on/off, cooldown, who, keywords), not what it says.
const BUILT_IN_HANDLERS = {
  ping: () => 'Pong!',

  commands: (event) => `@${event.chatter_user_name} Commands for this channel: `
    + `${publicUrl()}/${event.broadcaster_user_login}/commands`,

  // These ask Twitch through info (see ./streamInfo.js). No info (tests): no answer.
  uptime: async (event, { info }) => {
    if (!info) return null;
    const since = await info.liveSince(event.broadcaster_user_id);
    return since
      ? `${event.broadcaster_user_name} has been live for ${formatUptime(since)}.`
      : `${event.broadcaster_user_name} is offline.`;
  },

  game: async (event, { info }) => {
    if (!info) return null;
    const { game } = await info.channel(event.broadcaster_user_id);
    return game ? `${event.broadcaster_user_name} is playing ${game}.` : `${event.broadcaster_user_name} has no game set.`;
  },

  title: async (event, { info }) => {
    if (!info) return null;
    const { title } = await info.channel(event.broadcaster_user_id);
    return title ? `Title: ${title}` : `${event.broadcaster_user_name} has no title set.`;
  },

  // !followage: yourself. !followage <name>: someone else.
  followage: async (event, { info, args }) => {
    if (!info) return null;
    const channel = event.broadcaster_user_name;
    const arg = (args[0] || '').replace(/^@/, '');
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

  so: async (event, { info, args }) => {
    if (!info) return null;
    const login = (args[0] || '').replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9_]{3,25}$/.test(login)) return `@${event.chatter_user_name} Usage: !so <name>`;
    const user = await info.user(login);
    if (!user) return `@${event.chatter_user_name} I cannot find a Twitch account called ${login}.`;
    const { game } = await info.channel(user.id);
    const playing = game ? ` They were last playing ${game}.` : '';
    return `Go check out ${user.displayName} at twitch.tv/${user.login}!${playing}`;
  },

  // !permit <name>: may post links for a minute (links filter, see ./moderation.js).
  permit: (event, { args }) => {
    const login = (args[0] || '').replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9_]{3,25}$/.test(login)) return `@${event.chatter_user_name} Usage: !permit <name>`;
    moderation.permit(event.broadcaster_user_id, login);
    return `@${event.chatter_user_name} ${login} may post a link in the next ${moderation.PERMIT_MS / 1000} seconds.`;
  },

  // !quote, !quote 12, !quote <word>; moderators also add, edit and remove.
  quote: async (event, { args, info }) => {
    const channelId = event.broadcaster_user_id;
    const action = (args[0] || '').toLowerCase();
    const reply = (text) => `@${event.chatter_user_name} ${text}`;
    if (QUOTE_ACTIONS.includes(action)) {
      if (!hasBadge(event, 'broadcaster', 'moderator')) return reply('Only moderators can change quotes.');
      try {
        if (action === 'add') {
          if (args.length < 2) return reply('Usage: !quote add <text>');
          let game = '';
          if (info) game = (await info.channel(channelId).catch(() => ({}))).game || '';
          const quote = quotes.addQuote(channelId, args.slice(1).join(' '), event.chatter_user_login, game);
          return reply(`Quote #${quote.number} added.`);
        }
        if (action === 'edit') {
          if (args.length < 3) return reply('Usage: !quote edit <number> <text>');
          const quote = quotes.updateQuote(channelId, args[1], { text: args.slice(2).join(' ') });
          return reply(`Quote #${quote.number} changed.`);
        }
        if (args.length < 2) return reply('Usage: !quote remove <number>');
        return reply(`Quote #${quotes.removeQuote(channelId, args[1])} removed.`);
      } catch (err) {
        if (err instanceof store.CommandError) return reply(err.message);
        throw err;
      }
    }
    if (/^#?\d+$/.test(args[0] || '')) {
      const quote = quotes.getQuote(channelId, args[0]);
      return quote ? quotes.formatQuote(quote) : reply(`There is no quote #${args[0].replace('#', '')}.`);
    }
    const search = args.join(' ');
    const quote = quotes.randomQuote(channelId, search);
    if (quote) return quotes.formatQuote(quote);
    return reply(search ? `No quote with "${search.slice(0, 50)}" in it.` : 'There are no quotes yet. Moderators: !quote add <text>');
  },

  command: (event, { text }) => `@${event.chatter_user_name} ${manageCommand(event, text)}`,

  regular: (event, { text }) => `@${event.chatter_user_name} ${manageRegular(event, text)}`,
};

// A message without "!": the first command with a keyword in it answers. Custom
// commands first (by name), then built-ins.
async function handleKeywords(event, text, say, info) {
  const channelId = event.broadcaster_user_id;
  const matches = (c) => c.enabled && c.keywords.some((keyword) => containsKeyword(text, keyword));

  const command = store.listCommands(channelId).find(matches);
  if (command) return runCommand(event, command, say, info, null);
  const builtin = builtins.listBuiltins(channelId).find(matches);
  if (builtin) await runBuiltin(event, builtin, { text, args: [], info }, say);
}

// Answers with a custom command, if this chatter may use it and it is not on cooldown.
// target: the first word after the command (for {touser}), or null.
async function runCommand(event, command, say, info, target) {
  const channelId = event.broadcaster_user_id;
  if (!canUse(event, command)) return;
  if (onCooldown(channelId, command.name, command.cooldown * 1000)) return;

  const count = store.recordUse(channelId, command.name);
  const text = event.message.text.trim();
  const words = text.startsWith('!') ? text.split(/\s+/).slice(1) : [];
  // First what the chatter typed, so {game:{1}} works; then the rest.
  const filled = fillVariables(command.response, wordValues(words, target || event.chatter_user_name));
  await say(fillVariables(filled, {
    ...localValues(event),
    user: event.chatter_user_name,
    channel: event.broadcaster_user_name,
    count,
    ...await twitchValues(event, filled, info),
  }));
}

// The text of a command the bot posts on its own (a timer, see ./timers.js). Nobody
// used it, so {user} and {touser} are the streamer, and {count} does not go up.
// channel: { id, login, displayName }.
async function timerText(channel, command, info = null) {
  const event = {
    broadcaster_user_id: channel.id,
    broadcaster_user_name: channel.displayName,
    chatter_user_id: channel.id,
    chatter_user_name: channel.displayName,
  };
  const filled = fillVariables(command.response, wordValues([], channel.displayName));
  return fillVariables(filled, {
    ...localValues(event),
    user: channel.displayName,
    channel: channel.displayName,
    count: command.useCount,
    ...await twitchValues(event, filled, info),
  });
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
    // Aliases: !command alias dc discord, !command unalias dc.
    if (action.toLowerCase() === 'alias') {
      const targetName = response.trim().split(/\s+/)[0];
      if (!targetName) return USAGE;
      const { alias, target } = aliases.addAlias(channelId, name, targetName);
      return `!${alias} now does the same as !${target}.`;
    }
    if (action.toLowerCase() === 'unalias') {
      const { alias, target } = aliases.removeAlias(channelId, name);
      return `!${alias} is no longer an alias of !${target}.`;
    }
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

module.exports = { handleChatMessage, fillVariables, containsKeyword, timerText };
