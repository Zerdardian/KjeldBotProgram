const fs = require('fs');
const path = require('path');

// Load settings (Twitch keys etc.) from .env into process.env, if the file exists.
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

// Load the Express library (installed with `npm install express`).
const express = require('express');
const session = require('express-session');
const crypto = require('crypto');
const { setupLiveReload } = require('./liveReload');
const { setupAuth } = require('./auth');
const { apiRouter } = require('./api');
const { setupProfile } = require('./profile');
const { renderView, escapeHtml } = require('./renderView');
const bot = require('./bot/bot');
const { isAdmin } = require('./access');

// The version number lives in package.json; read it from there so it is set in one place.
const { version } = require('../package.json');

// Create the app. Routes and middleware are attached to this object.
const app = express();

// Use the PORT environment variable if it is set, otherwise 3000.
const PORT = process.env.PORT || 3000;

// In dev mode, this returns a <script> that refreshes the browser; otherwise ''.
const liveReloadScript = setupLiveReload(app);

// Files in src/public (like dashboard.js) are sent to the browser as they are.
app.use(express.static(path.join(__dirname, 'public')));

// Sessions: a cookie that lets the server remember who is logged in.
// SESSION_SECRET signs the cookie so it cannot be faked. Without it, a random one is
// made at startup, which logs everyone out each time the server restarts.
let sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret) {
  console.warn('SESSION_SECRET is not set in .env: you will be logged out on every restart.');
  sessionSecret = crypto.randomBytes(32).toString('hex');
}
app.use(session({
  name: 'kjeldbot.sid',
  secret: sessionSecret,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax' },
}));

// Login with Twitch: /auth/twitch, /auth/twitch/callback and /auth/logout.
setupAuth(app, PORT);

// The JSON API: every address that starts with /api is handled in src/api.js.
app.use('/api', apiRouter);

// The "logged in as ... / log in" part of the page.
function accountHtml(user) {
  if (!user) return '<p><a href="/auth/twitch">Log in with Twitch</a></p>';
  return `<form method="post" action="/auth/logout">
      Logged in as <a href="/${escapeHtml(user.login)}/"><strong>${escapeHtml(user.displayName)}</strong></a>
      <button type="submit">Log out</button>
    </form>`;
}

// The bot controls: only for someone who is logged in, plus the admin part for admins.
function botPanelHtml(user) {
  if (!user) return '';
  const adminPanel = isAdmin(user.login) ? renderView('partials/admin-panel.html', {}) : '';
  return renderView('partials/bot-panel.html', { adminPanel });
}

// Route: when a browser asks for "/", send the dashboard page from src/views/index.html.
app.get('/', (req, res) => {
  res.send(renderView('index.html', {
    version,
    account: accountHtml(req.session.user),
    botPanel: botPanelHtml(req.session.user),
    liveReload: liveReloadScript,
  }));
});

// Profile page: /<username>/. Matches almost any address, so keep it below the other routes.
setupProfile(app, { version, liveReloadScript });

// 404 handler: Express only gets here when no route above matched the request.
// Keep this below all other routes.
app.use((req, res) => {
  res.status(404).send(renderView('404.html', { version, liveReload: liveReloadScript }));
});

// Start listening for requests on the chosen port.
app.listen(PORT, () => {
  console.log(`KjeldBot v${version} dashboard running at http://localhost:${PORT}`);

  // Start the bot right away if a bot account is connected. It joins every saved channel.
  if (bot.hasBotAccount()) {
    bot.start().catch((err) => console.error('Bot could not start:', err.message));
  }
});
