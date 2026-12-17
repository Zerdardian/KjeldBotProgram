// The JSON API, available under /api. Every answer is JSON, including errors.
//
//   GET  /api/status     public: dashboard version, uptime and bot state
//   GET  /api/me         logged in only: the Twitch account you are logged in with, and
//                        the channels you help manage as a moderator
//   GET    /api/bot          any access: bot status, and the bot in the channel
//   POST   /api/bot/channel  owner: add the bot to your own channel
//   PUT    /api/bot/channel  settings: { "sharedChatOwnOnly": true|false }
//   DELETE /api/bot/channel  settings: remove the bot from the channel
//   POST   /api/bot/say      chat: send { "message": "..." } as the bot in the channel
//   GET    /api/commands          commands: the custom commands of the channel
//   POST   /api/commands          commands: add { "name": "discord", "response": "..." }
//   GET    /api/commands/:name    commands: one command, with all its settings
//   PUT    /api/commands/:name    commands: change any of { "response", "enabled", "cooldown",
//                                 "allowed", "keywords" } (see src/bot/commandStore.js)
//   DELETE /api/commands/:name    commands: remove a command
//   GET    /api/builtins          commands: the built-in commands, with the channel's settings
//   GET    /api/builtins/:name    commands: one built-in, with the channel's settings
//   PUT    /api/builtins/:name    commands: change any of { "enabled", "cooldown", "allowed",
//                                 "keywords" } it has (the text is fixed)
//   GET    /api/regulars          regulars: the regulars of the channel
//   POST   /api/regulars          regulars: add { "login": "someviewer" }
//   DELETE /api/regulars/:login   regulars: remove a regular
//   GET    /api/events            settings: what the bot says on follows, subs, raids, bits and
//                                 going live, and the channel's recent events
//   PUT    /api/events/:type      settings: change any of { "enabled", "message", "minAmount",
//                                 "discordWebhook" } (see src/bot/eventStore.js)
//   POST   /api/events/:type/test settings: answer a made-up event, as a real one would be
//   GET    /api/moderators        owner: your dashboard moderators
//   POST   /api/moderators        owner: add { "login": "somemod", "permissions": ["commands"] }
//   PUT    /api/moderators/:login owner: change { "permissions": [...] }
//   DELETE /api/moderators/:login owner: remove a moderator
//   POST   /api/bot/start    admins: turn the bot on
//   POST   /api/bot/stop     admins: turn the bot off (in every channel)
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
const commands = require('./bot/commandStore');
const { getChannel } = require('./bot/channelStore');
const regulars = require('./bot/regularStore');
const builtins = require('./bot/builtinCommands');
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

// Settings of the bot in the channel. For now: { "sharedChatOwnOnly": true|false }.
router.put('/bot/channel', forChannel('settings'), (req, res) => {
  const { sharedChatOwnOnly } = req.body || {};
  if (typeof sharedChatOwnOnly !== 'boolean') {
    return res.status(400).json({ error: 'Send { "sharedChatOwnOnly": true } or false.' });
  }
  if (!getChannel(req.access.channel.id)) {
    return res.status(404).json({ error: 'The bot is not in this channel.' });
  }
  bot.setSharedChatOwnOnly(req.access.channel.id, sharedChatOwnOnly);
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

// Changes any of { response, enabled, cooldown, allowed, keywords }: see commandStore.js.
router.put('/commands/:name', forChannel('commands'), (req, res) => {
  const { response, enabled, cooldown, allowed, keywords } = req.body || {};
  const command = commands.updateCommand(req.access.channel.id, req.params.name, {
    response, enabled: enabled === undefined ? undefined : Boolean(enabled), cooldown, allowed, keywords,
  });
  res.json({ command });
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
  const { enabled, response, cooldown, allowed, keywords } = req.body || {};
  if (enabled !== undefined && typeof enabled !== 'boolean') {
    return res.status(400).json({ error: '"enabled" must be true or false.' });
  }
  const builtin = builtins.updateBuiltin(req.access.channel.id, req.params.name, {
    enabled, response, cooldown, allowed, keywords,
  });
  res.json({ builtin });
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
