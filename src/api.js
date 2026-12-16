// The JSON API, available under /api. Every answer is JSON, including errors.
//
//   GET /api/status   public: dashboard version, uptime and bot state
//   GET /api/me       logged in only: the Twitch account you are logged in with
//
// Add new endpoints to this router. Put requireLogin in front of anything that
// should not be public (which is almost everything that controls the bot).

const express = require('express');
const { version } = require('../package.json');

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

router.get('/status', (req, res) => {
  res.json({
    version,
    uptimeSeconds: Math.round(process.uptime()),
    bot: { connected: false }, // Placeholder until the Twitch chat bot exists.
  });
});

router.get('/me', requireLogin, (req, res) => {
  res.json({ user: req.session.user });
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

module.exports = { apiRouter: router, requireLogin };
