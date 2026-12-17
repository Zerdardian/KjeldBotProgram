// The JSON API, available under /api. Every answer is JSON, including errors.
//
//   GET  /api/status     public: dashboard version, uptime and bot state
//   GET  /api/me         logged in only: the Twitch account you are logged in with
//   GET    /api/bot          logged in: bot status, and the bot in your own channel
//   POST   /api/bot/channel  logged in: add the bot to your own channel
//   PUT    /api/bot/channel  logged in: settings, { "sharedChatOwnOnly": true|false }
//   DELETE /api/bot/channel  logged in: remove the bot from your own channel
//   POST   /api/bot/say      logged in: send { "message": "..." } as the bot in your channel
//   GET    /api/commands          logged in: the custom commands of your channel
//   POST   /api/commands          logged in: add { "name": "discord", "response": "..." }
//   GET    /api/commands/:name    logged in: one command, with all its settings
//   PUT    /api/commands/:name    logged in: change any of { "response", "enabled", "cooldown",
//                                 "allowed", "keywords" } (see src/bot/commandStore.js)
//   DELETE /api/commands/:name    logged in: remove a command
//   GET    /api/builtins          logged in: the built-in commands, with your settings
//   GET    /api/builtins/:name    logged in: one built-in, with your settings
//   PUT    /api/builtins/:name    logged in: change any of { "enabled", "cooldown", "allowed",
//                                 "keywords" } it has (the text is fixed)
//   GET    /api/regulars          logged in: the regulars of your channel
//   POST   /api/regulars          logged in: add { "login": "someviewer" }
//   DELETE /api/regulars/:login   logged in: remove a regular
//   POST   /api/bot/start    admins: turn the bot on
//   POST   /api/bot/stop     admins: turn the bot off (in every channel)
//
// "Your own channel" is always the channel of the logged-in Twitch account, so nobody
// can add the bot to (or chat as the bot in) someone else's channel.
//
// Add new endpoints to this router. Put requireLogin (or requireAdmin) in front of
// anything that should not be public.

const express = require('express');
const { version } = require('../package.json');
const bot = require('./bot/bot');
const { isAdmin } = require('./access');
const commands = require('./bot/commandStore');
const { getChannel } = require('./bot/channelStore');
const regulars = require('./bot/regularStore');
const builtins = require('./bot/builtinCommands');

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

// The bot status as the logged-in user may see it.
function botStatusFor(user) {
  return { ...bot.getStatus({ channelId: user.id, isAdmin: isAdmin(user.login) }), isAdmin: isAdmin(user.login) };
}

router.get('/status', (req, res) => {
  res.json({
    version,
    uptimeSeconds: Math.round(process.uptime()),
    bot: { connected: bot.isConnected() },
  });
});

router.get('/me', requireLogin, (req, res) => {
  res.json({ user: req.session.user });
});

router.get('/bot', requireLogin, (req, res) => {
  res.json(botStatusFor(req.session.user));
});

router.post('/bot/channel', requireLogin, async (req, res) => {
  if (!bot.hasBotAccount()) {
    return res.status(400).json({ error: 'The bot is not set up yet: an admin must connect the bot account first.' });
  }
  const { id, login, displayName } = req.session.user;
  await bot.joinChannel({ id, login, displayName });
  res.json(botStatusFor(req.session.user));
});

// Settings of the bot in your own channel. For now: { "sharedChatOwnOnly": true|false }.
router.put('/bot/channel', requireLogin, (req, res) => {
  const { sharedChatOwnOnly } = req.body || {};
  if (typeof sharedChatOwnOnly !== 'boolean') {
    return res.status(400).json({ error: 'Send { "sharedChatOwnOnly": true } or false.' });
  }
  if (!getChannel(req.session.user.id)) {
    return res.status(404).json({ error: 'The bot is not in your channel.' });
  }
  bot.setSharedChatOwnOnly(req.session.user.id, sharedChatOwnOnly);
  res.json(botStatusFor(req.session.user));
});

router.delete('/bot/channel', requireLogin, async (req, res) => {
  await bot.leaveChannel(req.session.user.id);
  res.json(botStatusFor(req.session.user));
});

router.post('/bot/say', requireLogin, async (req, res) => {
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  // Twitch allows chat messages of at most 500 characters.
  if (!message || message.length > 500) {
    return res.status(400).json({ error: 'Send a message of 1 to 500 characters.' });
  }
  await bot.say(req.session.user.id, message);
  res.json({ sent: true });
});

// ---------- Custom commands (always of your own channel) ----------

router.get('/commands', requireLogin, (req, res) => {
  res.json({ commands: commands.listCommands(req.session.user.id) });
});

router.post('/commands', requireLogin, (req, res) => {
  const { name, response } = req.body || {};
  const command = commands.addCommand(req.session.user.id, name, response, req.session.user.login);
  res.status(201).json({ command });
});

router.get('/commands/:name', requireLogin, (req, res) => {
  const name = commands.normalizeName(req.params.name);
  const command = commands.getCommand(req.session.user.id, name);
  if (!command) return res.status(404).json({ error: `Command !${name} does not exist.` });
  res.json({ command });
});

// Changes any of { response, enabled, cooldown, allowed, keywords }: see commandStore.js.
router.put('/commands/:name', requireLogin, (req, res) => {
  const { response, enabled, cooldown, allowed, keywords } = req.body || {};
  const command = commands.updateCommand(req.session.user.id, req.params.name, {
    response, enabled: enabled === undefined ? undefined : Boolean(enabled), cooldown, allowed, keywords,
  });
  res.json({ command });
});

router.delete('/commands/:name', requireLogin, (req, res) => {
  commands.removeCommand(req.session.user.id, req.params.name);
  res.json({ removed: true });
});

// ---------- Built-in commands (always of your own channel) ----------
// Settings like custom commands, but the text is fixed and they cannot be added or
// removed (see src/bot/builtinCommands.js).

router.get('/builtins', requireLogin, (req, res) => {
  res.json({ builtins: builtins.listBuiltins(req.session.user.id) });
});

router.get('/builtins/:name', requireLogin, (req, res) => {
  res.json({ builtin: builtins.getBuiltinSettings(req.session.user.id, req.params.name) });
});

router.put('/builtins/:name', requireLogin, (req, res) => {
  const { enabled, response, cooldown, allowed, keywords } = req.body || {};
  if (enabled !== undefined && typeof enabled !== 'boolean') {
    return res.status(400).json({ error: '"enabled" must be true or false.' });
  }
  const builtin = builtins.updateBuiltin(req.session.user.id, req.params.name, {
    enabled, response, cooldown, allowed, keywords,
  });
  res.json({ builtin });
});

// ---------- Regulars (always of your own channel) ----------

router.get('/regulars', requireLogin, (req, res) => {
  res.json({ regulars: regulars.listRegulars(req.session.user.id) });
});

router.post('/regulars', requireLogin, (req, res) => {
  const login = regulars.addRegular(req.session.user.id, req.body?.login, req.session.user.login);
  res.status(201).json({ login });
});

router.delete('/regulars/:login', requireLogin, (req, res) => {
  regulars.removeRegular(req.session.user.id, req.params.login);
  res.json({ removed: true });
});

// ---------- Admin ----------

router.post('/bot/start', requireAdmin, async (req, res) => {
  await bot.start();
  res.json(botStatusFor(req.session.user));
});

router.post('/bot/stop', requireAdmin, (req, res) => {
  bot.stop();
  res.json(botStatusFor(req.session.user));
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

module.exports = { apiRouter: router, requireLogin, requireAdmin };
