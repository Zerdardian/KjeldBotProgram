// The JSON API, available under /api. Every answer is JSON, including errors.
//
//   GET  /api/status     public: dashboard version, uptime and bot state
//   GET  /api/me         logged in only: the Twitch account you are logged in with, and
//                        the channels you help manage as a moderator
//   GET    /api/dashboard    any access: everything for the dashboard you may see (stream,
//                            bot, counters, recent events, moderation, totals)
//   GET    /api/bot          any access: bot status, and the bot in the channel
//   POST   /api/bot/channel  owner: add the bot to your own channel
//   PUT    /api/bot/channel  settings: any of { "sharedChatOwnOnly": true|false,
//                            "timezone": "Europe/Amsterdam" ('' = the server's) }
//   DELETE /api/bot/channel  settings: remove the bot from the channel
//   POST   /api/bot/say      chat: send { "message": "..." } as the bot in the channel
//   GET    /api/commands          commands: the custom commands of the channel
//   POST   /api/commands          commands: add { "name": "discord", "response": "..." }
//   GET    /api/commands/:name    commands: one command, with all its settings
//   PUT    /api/commands/:name    commands: change any of { "response", "enabled", "cooldown",
//                                 "allowed", "keywords", "timer", "aliases" } (see
//                                 src/bot/commandStore.js and src/bot/aliasStore.js)
//   DELETE /api/commands/:name    commands: remove a command
//   GET    /api/builtins          commands: the built-in commands, with the channel's settings
//   GET    /api/builtins/:name    commands: one built-in, with the channel's settings
//   PUT    /api/builtins/:name    commands: change any of { "enabled", "cooldown", "allowed",
//                                 "keywords" } it has (the text is fixed), and "aliases"
//   GET    /api/regulars          regulars: the regulars of the channel
//   POST   /api/regulars          regulars: add { "login": "someviewer" }
//   DELETE /api/regulars/:login   regulars: remove a regular
//   GET    /api/counters          counters: the counters of the channel
//   POST   /api/counters          counters: add { "name": "deaths", "value": 0, "response": "Deaths: {value}" }
//   PUT    /api/counters/:name    counters: change any of { "value", "response", "allowed" }
//   POST   /api/counters/:name/add counters: add { "amount": 1 } (or -1, 5, ...)
//   DELETE /api/counters/:name    counters: remove a counter
//   GET    /api/quotes            quotes: the quotes of the channel
//   POST   /api/quotes            quotes: add { "text": "...", "game": "Minecraft" }
//   PUT    /api/quotes/:number    quotes: change any of { "text", "game" }
//   DELETE /api/quotes/:number    quotes: remove a quote
//   GET    /api/events            settings: what the bot says on follows, subs, raids, bits and
//                                 going live, and the channel's recent events
//   PUT    /api/events/:type      settings: change any of { "enabled", "message", "minAmount",
//                                 "discordWebhook" } (see src/bot/eventStore.js)
//   POST   /api/events/:type/test settings: answer a made-up event, as a real one would be
//   GET    /api/moderation        moderation: the filters, what the bot did, and problems
//   PUT    /api/moderation/:type  moderation: change a filter (see src/bot/moderationStore.js)
//   GET    /api/moderators        owner: your dashboard moderators
//   POST   /api/moderators        owner: add { "login": "somemod", "permissions": ["commands"] }
//   PUT    /api/moderators/:login owner: change { "permissions": [...] }
//   DELETE /api/moderators/:login owner: remove a moderator
//   POST   /api/bot/start    admins: turn the bot on
//   POST   /api/bot/stop     admins: turn the bot off (in every channel)
//   GET    /api/admin/backups   admins: the database backups, and the backup settings
//   POST   /api/admin/backups   admins: make a backup now
//   GET    /api/admin/allowed        admins: every account that may log in, and where it comes from
//   POST   /api/admin/allowed        admins: allow { "login": "somestreamer" } to log in
//   DELETE /api/admin/allowed/:login admins: take an account added on /admin off the list
//
// Which channel: your own, or add ?channel=<name> for a channel you help manage as a
// moderator. Before each endpoint above is what you need in that channel: "owner" (it
// is your own channel), or a permission the streamer gave you (see
// src/moderatorStore.js); "any access" means any one of them. Nobody can do anything in
// a channel that is not theirs and that they do not moderate.
//
// Add new endpoints to this router. Put requireLogin, requireAdmin or forChannel(...)
// in front of anything that should not be public.

const express = require('express');
const { version } = require('../package.json');
const bot = require('./bot/bot');
const { isAdmin, isAllowed, listAllowed, addAllowed, removeAllowed } = require('./access');
const { accessTo, allows } = require('./channelAccess');
const moderators = require('./moderatorStore');
const counters = require('./bot/counterStore');
const quotes = require('./bot/quoteStore');
const moderationStore = require('./bot/moderationStore');
const commands = require('./bot/commandStore');
const { getChannel, setTimezone } = require('./bot/channelStore');
const { isTimeZone, serverTimeZone } = require('./bot/timeText');
const streamerTokens = require('./streamerTokens');
const regulars = require('./bot/regularStore');
const builtins = require('./bot/builtinCommands');
const aliasStore = require('./bot/aliasStore');
const backups = require('./backups');
const { db } = require('./db');
const eventStore = require('./bot/eventStore');
const { recentEvents } = require('./bot/channelEvents');

const router = express.Router();

// Lets endpoints read JSON sent in a request body (req.body), for later POST endpoints.
router.use(express.json());

// Middleware: only lets the request through if someone is logged in.
function requireLogin(req, res, next) {
  if (!req.session.user) {
    return res.status(401).json({ error: 'Not logged in' });
  }
  next();
}

// Middleware: only lets bot admins (BOT_ADMINS in .env) through.
function requireAdmin(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: 'Not logged in' });
  if (!isAdmin(req.session.user.login)) return res.status(403).json({ error: 'Only bot admins can do this' });
  next();
}

// Middleware: the channel of this request (your own, or ?channel=<name>), if the
// logged-in user may do `need` there (see allows() in src/channelAccess.js).
// Puts the access in req.access: { channel: { id, login, displayName }, isOwner, permissions }.
function forChannel(need) {
  return (req, res, next) => {
    const user = req.session.user;
    if (!user) return res.status(401).json({ error: 'Not logged in' });
    const login = typeof req.query.channel === 'string' && req.query.channel ? req.query.channel : user.login;
    const access = accessTo(user, login);
    if (!access) {
      const error = login.toLowerCase() === user.login
        ? 'Your account can only help manage channels of streamers who made you a moderator.'
        : 'You are not a moderator of this channel.';
      return res.status(403).json({ error });
    }
    if (!allows(access, need)) {
      const error = need === 'owner'
        ? 'Only the streamer can do this.'
        : `${access.channel.displayName} did not give you access to this.`;
      return res.status(403).json({ error });
    }
    req.access = access;
    next();
  };
}

// The bot status as the logged-in user may see it, for the channel in `access`.
// Chat messages only with the chat permission. Admins also get every channel.
function botStatusFor(user, access) {
  const admin = isAdmin(user.login);
  const status = bot.getStatus({ channelId: access.channel.id, isAdmin: admin });
  if (status.myChannel && !allows(access, 'chat')) delete status.myChannel.messages;
  return {
    ...status,
    isAdmin: admin,
    serverTimeZone: serverTimeZone(),
    // The streamer's own permissions for the bot (see src/streamerTokens.js): only for them.
    ...(access.isOwner && isAllowed(user.login) && { streamerPermissions: streamerTokens.permissionList(access.channel.id) }),
    access: { channel: access.channel, isOwner: access.isOwner, permissions: access.permissions },
  };
}

router.get('/status', (req, res) => {
  res.json({
    version,
    uptimeSeconds: Math.round(process.uptime()),
    bot: { connected: bot.isConnected() },
  });
});

router.get('/me', requireLogin, (req, res) => {
  const user = req.session.user;
  res.json({
    user,
    // false: you can log in only because you moderate other channels.
    hasOwnChannel: isAllowed(user.login),
    moderatorOf: moderators.channelsFor(user),
  });
});

// The dashboard (/<username>/) in one answer: only the parts this user may see.
router.get('/dashboard', forChannel('any'), async (req, res) => {
  const { access } = req;
  const channelId = access.channel.id;
  const may = (permission) => allows(access, permission);
  const status = botStatusFor(req.session.user, access);
  const messages = status.myChannel?.messages;
  if (status.myChannel) delete status.myChannel.messages;

  const totals = {};
  if (may('commands')) {
    const list = commands.listCommands(channelId);
    totals.commands = list.length;
    totals.timers = list.filter((c) => c.enabled && c.timer.minutes > 0).length;
  }
  if (may('counters')) totals.counters = counters.listCounters(channelId).length;
  if (may('quotes')) totals.quotes = quotes.listQuotes(channelId).length;
  if (may('regulars')) totals.regulars = regulars.listRegulars(channelId).length;
  if (may('moderation')) totals.filters = moderationStore.listFilters(channelId).filter((f) => f.enabled).length;

  const moderation = may('moderation') ? bot.moderationStatus(channelId) : null;
  res.json({
    bot: status,
    stream: await bot.streamOverview(channelId),
    totals,
    counters: may('counters') ? counters.listCounters(channelId) : null,
    events: may('settings') ? recentEvents(channelId).filter((e) => !e.test).slice(0, 8)
      .map(({ type, user, time, months, tier, recipient, count, viewers, bits }) => ({
        type, user, time, months, tier, recipient, count, viewers, bits,
      })) : null,
    moderation: moderation && { recent: moderation.recent.slice(0, 5), problem: moderation.problem },
    chat: may('chat') && messages ? messages.slice(-5) : null,
  });
});

router.get('/bot', forChannel('any'), (req, res) => {
  res.json(botStatusFor(req.session.user, req.access));
});

router.post('/bot/channel', forChannel('owner'), async (req, res) => {
  if (!bot.hasBotAccount()) {
    return res.status(400).json({ error: 'The bot is not set up yet: an admin must connect the bot account first.' });
  }
  await bot.joinChannel(req.access.channel);
  res.json(botStatusFor(req.session.user, req.access));
});

// Settings of the bot in the channel: any of { "sharedChatOwnOnly": true|false,
// "timezone": "Europe/Amsterdam" } ('' = the server's time zone).
router.put('/bot/channel', forChannel('settings'), (req, res) => {
  const { sharedChatOwnOnly, timezone } = req.body || {};
  if (sharedChatOwnOnly === undefined && timezone === undefined) {
    return res.status(400).json({ error: 'Send { "sharedChatOwnOnly": true|false } and/or { "timezone": "Europe/Amsterdam" }.' });
  }
  if (sharedChatOwnOnly !== undefined && typeof sharedChatOwnOnly !== 'boolean') {
    return res.status(400).json({ error: 'sharedChatOwnOnly must be true or false.' });
  }
  if (timezone !== undefined && timezone !== '' && !isTimeZone(timezone)) {
    return res.status(400).json({ error: `"${String(timezone).slice(0, 50)}" is not a time zone. Use a name like Europe/Amsterdam.` });
  }
  if (!getChannel(req.access.channel.id)) {
    return res.status(404).json({ error: 'The bot is not in this channel.' });
  }
  if (sharedChatOwnOnly !== undefined) bot.setSharedChatOwnOnly(req.access.channel.id, sharedChatOwnOnly);
  if (timezone !== undefined) setTimezone(req.access.channel.id, timezone);
  res.json(botStatusFor(req.session.user, req.access));
});

router.delete('/bot/channel', forChannel('settings'), async (req, res) => {
  await bot.leaveChannel(req.access.channel.id);
  console.log(`Bot removed from ${req.access.channel.login} by ${req.session.user.login}`);
  res.json(botStatusFor(req.session.user, req.access));
});

router.post('/bot/say', forChannel('chat'), async (req, res) => {
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  // Twitch allows chat messages of at most 500 characters.
  if (!message || message.length > 500) {
    return res.status(400).json({ error: 'Send a message of 1 to 500 characters.' });
  }
  await bot.say(req.access.channel.id, message);
  res.json({ sent: true });
});

// ---------- Custom commands ----------

router.get('/commands', forChannel('commands'), (req, res) => {
  res.json({ commands: commands.listCommands(req.access.channel.id) });
});

router.post('/commands', forChannel('commands'), (req, res) => {
  const { name, response } = req.body || {};
  const command = commands.addCommand(req.access.channel.id, name, response, req.session.user.login);
  res.status(201).json({ command });
});

router.get('/commands/:name', forChannel('commands'), (req, res) => {
  const name = commands.normalizeName(req.params.name);
  const command = commands.getCommand(req.access.channel.id, name);
  if (!command) return res.status(404).json({ error: `Command !${name} does not exist.` });
  res.json({ command });
});

// Runs update(changes) and, if given, sets the command's aliases, all in one database
// transaction: when one part is refused, nothing changes. With only aliases, update is
// skipped (it would answer "nothing to change").
function updateWithAliases(channelId, name, changes, aliasList, update) {
  const defined = Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined));
  return db.transaction(() => {
    if (aliasList === undefined || Object.keys(defined).length > 0) update(defined);
    if (aliasList !== undefined) aliasStore.setAliases(channelId, name, aliasList);
  })();
}

// Changes any of { response, enabled, cooldown, allowed, keywords, timer, aliases }: see
// commandStore.js and aliasStore.js.
router.put('/commands/:name', forChannel('commands'), (req, res) => {
  const channelId = req.access.channel.id;
  const { response, enabled, cooldown, allowed, keywords, timer, aliases } = req.body || {};
  const name = commands.normalizeName(req.params.name);
  if (aliases !== undefined && !commands.getCommand(channelId, name)) {
    return res.status(404).json({ error: `Command !${name} does not exist.` });
  }
  updateWithAliases(channelId, name, {
    response, enabled: enabled === undefined ? undefined : Boolean(enabled), cooldown, allowed, keywords, timer,
  }, aliases, (changes) => commands.updateCommand(channelId, name, changes));
  res.json({ command: commands.getCommand(channelId, name) });
});

router.delete('/commands/:name', forChannel('commands'), (req, res) => {
  commands.removeCommand(req.access.channel.id, req.params.name);
  res.json({ removed: true });
});

// ---------- Built-in commands ----------
// Settings like custom commands, but the text is fixed and they cannot be added or
// removed (see src/bot/builtinCommands.js). Same permission as custom commands.

router.get('/builtins', forChannel('commands'), (req, res) => {
  res.json({ builtins: builtins.listBuiltins(req.access.channel.id) });
});

router.get('/builtins/:name', forChannel('commands'), (req, res) => {
  res.json({ builtin: builtins.getBuiltinSettings(req.access.channel.id, req.params.name) });
});

router.put('/builtins/:name', forChannel('commands'), (req, res) => {
  const channelId = req.access.channel.id;
  const { enabled, response, cooldown, allowed, keywords, aliases } = req.body || {};
  if (enabled !== undefined && typeof enabled !== 'boolean') {
    return res.status(400).json({ error: '"enabled" must be true or false.' });
  }
  const { name } = builtins.getBuiltinSettings(channelId, req.params.name); // 404 for an unknown name.
  updateWithAliases(channelId, name, { enabled, response, cooldown, allowed, keywords }, aliases,
    (changes) => builtins.updateBuiltin(channelId, name, changes));
  res.json({ builtin: builtins.getBuiltinSettings(channelId, name) });
});

// ---------- Regulars ----------

router.get('/regulars', forChannel('regulars'), (req, res) => {
  res.json({ regulars: regulars.listRegulars(req.access.channel.id) });
});

router.post('/regulars', forChannel('regulars'), (req, res) => {
  const login = regulars.addRegular(req.access.channel.id, req.body?.login, req.session.user.login);
  res.status(201).json({ login });
});

router.delete('/regulars/:login', forChannel('regulars'), (req, res) => {
  regulars.removeRegular(req.access.channel.id, req.params.login);
  res.json({ removed: true });
});

// ---------- Twitch events (follows, subs, raids, bits, going live) ----------

router.get('/events', forChannel('settings'), (req, res) => {
  const channelId = req.access.channel.id;
  res.json({
    events: eventStore.listSettings(channelId),
    recent: recentEvents(channelId).map(({ type, user, time, test, months, tier, recipient, count, viewers, bits }) => ({
      type, user, time, test: Boolean(test), months, tier, recipient, count, viewers, bits,
    })),
  });
});

router.put('/events/:type', forChannel('settings'), (req, res) => {
  const { enabled, message, minAmount, discordWebhook } = req.body || {};
  const event = eventStore.updateSetting(req.access.channel.id, req.params.type, {
    enabled, message, minAmount, discordWebhook,
  });
  res.json({ event });
});

router.post('/events/:type/test', forChannel('settings'), async (req, res) => {
  const result = await bot.testEvent(req.access.channel, req.params.type, req.session.user.displayName);
  res.json(result);
});

// ---------- Counters ----------

router.get('/counters', forChannel('counters'), (req, res) => {
  res.json({ counters: counters.listCounters(req.access.channel.id) });
});

router.post('/counters', forChannel('counters'), (req, res) => {
  const { name, value, response } = req.body || {};
  const counter = counters.addCounter(req.access.channel.id, name, req.session.user.login, { value, response });
  res.status(201).json({ counter });
});

router.put('/counters/:name', forChannel('counters'), (req, res) => {
  const { value, response, allowed } = req.body || {};
  res.json({ counter: counters.updateCounter(req.access.channel.id, req.params.name, { value, response, allowed }) });
});

router.post('/counters/:name/add', forChannel('counters'), (req, res) => {
  res.json({ counter: counters.addToCounter(req.access.channel.id, req.params.name, req.body?.amount ?? 1) });
});

router.delete('/counters/:name', forChannel('counters'), (req, res) => {
  counters.removeCounter(req.access.channel.id, req.params.name);
  res.json({ removed: true });
});

// ---------- Quotes ----------

router.get('/quotes', forChannel('quotes'), (req, res) => {
  res.json({ quotes: quotes.listQuotes(req.access.channel.id) });
});

router.post('/quotes', forChannel('quotes'), (req, res) => {
  const { text, game } = req.body || {};
  res.status(201).json({ quote: quotes.addQuote(req.access.channel.id, text, req.session.user.login, game) });
});

router.put('/quotes/:number', forChannel('quotes'), (req, res) => {
  const { text, game } = req.body || {};
  res.json({ quote: quotes.updateQuote(req.access.channel.id, req.params.number, { text, game }) });
});

router.delete('/quotes/:number', forChannel('quotes'), (req, res) => {
  quotes.removeQuote(req.access.channel.id, req.params.number);
  res.json({ removed: true });
});

// ---------- Moderation filters ----------

router.get('/moderation', forChannel('moderation'), (req, res) => {
  const channelId = req.access.channel.id;
  res.json({
    filters: moderationStore.listFilters(channelId),
    exemptGroups: moderationStore.EXEMPT_GROUPS,
    ...bot.moderationStatus(channelId),
    // Whether the streamer allowed the bot to moderate with their login.
    streamerAllowed: {
      deleteMessages: streamerTokens.hasScope(channelId, 'moderator:manage:chat_messages'),
      timeouts: streamerTokens.hasScope(channelId, 'moderator:manage:banned_users'),
    },
  });
});

router.put('/moderation/:type', forChannel('moderation'), (req, res) => {
  const filter = moderationStore.updateFilter(req.access.channel.id, req.params.type, req.body || {});
  console.log(`${req.session.user.login} changed the ${filter.label} filter of ${req.access.channel.login}`);
  res.json({ filter });
});

// ---------- Dashboard moderators (only the streamer) ----------

router.get('/moderators', forChannel('owner'), (req, res) => {
  res.json({
    moderators: moderators.listModerators(req.access.channel.id),
    permissions: moderators.PERMISSIONS,
  });
});

router.post('/moderators', forChannel('owner'), (req, res) => {
  const { login, permissions } = req.body || {};
  const moderator = moderators.addModerator(req.access.channel, login, permissions ?? moderators.DEFAULT_PERMISSIONS);
  console.log(`${req.access.channel.login} added dashboard moderator ${moderator.login} (${moderator.permissions.join(', ') || 'no permissions'})`);
  res.status(201).json({ moderator });
});

router.put('/moderators/:login', forChannel('owner'), (req, res) => {
  const moderator = moderators.updateModerator(req.access.channel.id, req.params.login, req.body?.permissions);
  res.json({ moderator });
});

router.delete('/moderators/:login', forChannel('owner'), (req, res) => {
  const login = moderators.removeModerator(req.access.channel.id, req.params.login);
  console.log(`${req.access.channel.login} removed dashboard moderator ${login}`);
  res.json({ removed: true });
});

// ---------- Admin ----------

router.post('/bot/start', requireAdmin, async (req, res) => {
  await bot.start();
  res.json(botStatusFor(req.session.user, accessTo(req.session.user, req.session.user.login)));
});

router.post('/bot/stop', requireAdmin, (req, res) => {
  bot.stop();
  res.json(botStatusFor(req.session.user, accessTo(req.session.user, req.session.user.login)));
});

// Who may log in. BOT_ADMINS and DASHBOARD_ALLOWED_USERS in .env are listed too, but
// can only be changed in .env.
router.get('/admin/allowed', requireAdmin, (req, res) => {
  res.json({ allowed: listAllowed() });
});

router.post('/admin/allowed', requireAdmin, (req, res) => {
  const entry = addAllowed(req.body?.login, req.session.user.login);
  console.log(`${req.session.user.login} allowed ${entry.login} to use the bot`);
  res.status(201).json({ allowed: entry });
});

router.delete('/admin/allowed/:login', requireAdmin, (req, res) => {
  const login = removeAllowed(req.params.login);
  console.log(`${req.session.user.login} took ${login} off the allowed list`);
  res.json({ removed: true });
});

// Database backups (see src/backups.js): the list and settings, and making one now.
router.get('/admin/backups', requireAdmin, (req, res) => {
  res.json(backups.backupStatus());
});

router.post('/admin/backups', requireAdmin, async (req, res) => {
  const backup = await backups.backupNow();
  console.log(`${req.session.user.login} made a backup: ${backup.name}`);
  res.status(201).json({ backup, ...backups.backupStatus() });
});

// Unknown /api/... address: answer with JSON instead of the HTML 404 page.
router.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Something went wrong: answer with JSON.
// - Mistakes by the caller (like broken JSON) have a 4xx status and a safe message to show.
// - Bugs on our side are 500: logged here, but the details are not sent to the caller.
router.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status >= 500) console.error('API error:', err);
  res.status(status).json({ error: err.expose ? err.message : 'Internal server error' });
});

module.exports = { apiRouter: router, requireLogin, requireAdmin, forChannel };
