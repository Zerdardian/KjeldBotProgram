const fs = require('fs');
const path = require('path');

// Load settings (Twitch keys etc.) from .env into process.env, if the file exists.
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

// Load the Express library (installed with `npm install express`).
const express = require('express');
const session = require('express-session');
const { SqliteSessionStore } = require('./db/sessionStore');
const { db } = require('./db');
const crypto = require('crypto');
const { setupLiveReload } = require('./liveReload');
const { setupAuth } = require('./auth');
const { apiRouter } = require('./api');
const { setupPages } = require('./pages');
const { configureLayout } = require('./layout');
const bot = require('./bot/bot');
const { startBackups, stopBackups } = require('./backups');

// The version number lives in package.json; read it from there so it is set in one place.
const { version } = require('../package.json');

// Create the app. Routes and middleware are attached to this object.
const app = express();

// Use the PORT environment variable if it is set, otherwise 3000.
const PORT = process.env.PORT || 3000;

// In dev mode, this returns a <script> that refreshes the browser; otherwise ''.
const liveReloadScript = setupLiveReload(app);

// Every page (and error page) shows the version and gets the live reload script.
configureLayout({ version, liveReloadScript });

// Files in src/public (like the page scripts in src/public/js) are sent to the browser as they are.
app.use(express.static(path.join(__dirname, 'public')));

// Sessions: a cookie that lets the server remember who is logged in. The sessions
// themselves are kept in the database, so a restart does not log anyone out.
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
  store: new SqliteSessionStore(),
  resave: false,
  saveUninitialized: false,
  // maxAge: stay logged in for 7 days, also after closing the browser.
  cookie: { httpOnly: true, sameSite: 'lax', maxAge: 7 * 24 * 60 * 60 * 1000 },
}));

// Login with Twitch: /auth/twitch, /auth/twitch/callback and /auth/logout.
setupAuth(app, PORT);

// The JSON API: every address that starts with /api is handled in src/api.js.
app.use('/api', apiRouter);

// The website's pages (/, /admin, /<username>/...) and the 404 and 500 pages: see src/pages.js.
// Keep this last: its /<username> routes and the 404 page match almost any address.
setupPages(app);

// Start listening for requests on the chosen port.
const server = app.listen(PORT, () => {
  console.log(`KjeldBot v${version} dashboard running at http://localhost:${PORT}`);

  // Start the bot right away if a bot account is connected. It joins every saved channel.
  if (bot.hasBotAccount()) {
    bot.start().catch((err) => console.error('Bot could not start:', err.message));
  }
  startBackups(); // Automatic database backups: see src/backups.js.
});

// Clean shutdown (Ctrl+C, or a host stopping the app): leave Twitch chat properly,
// stop accepting requests and close the database, so nothing is half written.
let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received: shutting down...`);

  // If something hangs, stop anyway after 5 seconds. unref(): this timer alone does
  // not keep Node running.
  setTimeout(() => {
    console.error('Shutdown took too long, stopping now.');
    process.exit(1);
  }, 5000).unref();

  bot.stop();
  server.close(async () => {
    await stopBackups(); // A backup that is being made is finished first.
    db.close();
    console.log('Stopped.');
    process.exit(0);
  });
  // Open connections (like the live reload connection) would keep server.close()
  // waiting forever: close them.
  server.closeAllConnections();
}
process.on('SIGINT', () => shutdown('SIGINT')); // Ctrl+C
process.on('SIGTERM', () => shutdown('SIGTERM')); // Hosting platforms use this
