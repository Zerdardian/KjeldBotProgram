// Shared setup for the tests. Require this FIRST in every test file: it sets the
// environment before any app code loads.
//
// - Every test file runs in its own process (node --test), with its own empty
//   in-memory database: tests never touch data/kjeldbot.db or .env.
// - startApp() runs a small web server with fake logged-in users: send the header
//   x-test-user: admin | normal | other | modOnly to be logged in as that user.

process.env.DATABASE_PATH = ':memory:';
process.env.TOKEN_ENCRYPTION_KEY = 'a'.repeat(64);
process.env.BOT_ADMINS = 'the_admin';
process.env.DASHBOARD_ALLOWED_USERS = 'normal_user,other_user';
process.env.TWITCH_CLIENT_ID = 'test-client-id';
process.env.TWITCH_CLIENT_SECRET = 'test-client-secret';
process.env.PUBLIC_URL = 'https://bot.example.com';

const express = require('express');
const session = require('express-session');

const users = {
  admin: { id: '1', login: 'the_admin', displayName: 'The_Admin' },
  normal: { id: '2', login: 'normal_user', displayName: 'Normal_User' },
  other: { id: '3', login: 'other_user', displayName: 'Other_User' },
  // Not in BOT_ADMINS or DASHBOARD_ALLOWED_USERS: may only log in as someone's moderator.
  modOnly: { id: '4', login: 'mod_only', displayName: 'Mod_Only' },
};

// Starts a web server on a free port. setup(app) adds the routes to test.
// Returns { request(path, options), close() }.
async function startApp(setup) {
  const app = express();
  app.use(session({ secret: 'test', resave: false, saveUninitialized: false }));
  app.use((req, res, next) => {
    const user = users[req.headers['x-test-user']];
    if (user) req.session.user = user;
    next();
  });
  setup(app);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s)); // Port 0: any free port.
  });
  const base = `http://localhost:${server.address().port}`;

  // options: { as: 'admin' | 'normal' | 'other' | 'modOnly', method, body, headers }
  function request(path, { as, method = 'GET', body, headers = {} } = {}) {
    return fetch(base + path, {
      method,
      redirect: 'manual', // Lets tests see redirects instead of following them.
      headers: {
        ...(as && { 'x-test-user': as }),
        ...(body && { 'Content-Type': 'application/json' }),
        ...headers,
      },
      body: body && JSON.stringify(body),
    });
  }

  return { request, close: () => new Promise((resolve) => server.close(resolve)) };
}

module.exports = { users, startApp };
