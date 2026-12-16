// Logging in to the dashboard with a Twitch account (OAuth "authorization code" flow).
//
// 1. /auth/twitch            sends the browser to Twitch to approve the login.
// 2. Twitch sends it back to /auth/twitch/callback?code=...
// 3. The server swaps that code for an access token and asks Twitch who the user is.
// 4. The user is stored in the session (a cookie), so the dashboard knows who is logged in.

const crypto = require('crypto');

const TWITCH_AUTHORIZE_URL = 'https://id.twitch.tv/oauth2/authorize';
const TWITCH_TOKEN_URL = 'https://id.twitch.tv/oauth2/token';
const TWITCH_USERS_URL = 'https://api.twitch.tv/helix/users';

// Settings come from .env (see .env.example).
function getConfig(port) {
  return {
    clientId: process.env.TWITCH_CLIENT_ID,
    clientSecret: process.env.TWITCH_CLIENT_SECRET,
    // Must match the "OAuth Redirect URL" of your app on dev.twitch.tv exactly.
    redirectUri: process.env.TWITCH_REDIRECT_URI || `http://localhost:${port}/auth/twitch/callback`,
  };
}

// Swap the one-time code from Twitch for an access token.
async function exchangeCodeForToken(config, code) {
  const response = await fetch(TWITCH_TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: config.redirectUri,
    }),
  });
  if (!response.ok) throw new Error(`Token request failed: ${response.status} ${await response.text()}`);
  const data = await response.json();
  return data.access_token;
}

// Ask the Twitch API which account the access token belongs to.
async function fetchTwitchUser(config, accessToken) {
  const response = await fetch(TWITCH_USERS_URL, {
    headers: { Authorization: `Bearer ${accessToken}`, 'Client-Id': config.clientId },
  });
  if (!response.ok) throw new Error(`User request failed: ${response.status} ${await response.text()}`);
  const { data } = await response.json();
  const user = data[0];
  return {
    id: user.id,
    login: user.login, // lowercase name, used in the profile URL: /<login>/
    displayName: user.display_name,
    profileImageUrl: user.profile_image_url,
    description: user.description,
    broadcasterType: user.broadcaster_type, // '', 'affiliate' or 'partner'
    createdAt: user.created_at,
  };
}

// The Twitch accounts that may use the dashboard, from DASHBOARD_ALLOWED_USERS in .env.
// Example: DASHBOARD_ALLOWED_USERS=kjeld,somemod  ->  ['kjeld', 'somemod']
function getAllowedUsers() {
  return (process.env.DASHBOARD_ALLOWED_USERS || '')
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);
}

// Adds the login and logout routes to the app.
function setupAuth(app, port) {
  const config = getConfig(port);
  const isConfigured = Boolean(config.clientId && config.clientSecret);
  if (!isConfigured) {
    console.warn('Twitch login is not set up: add TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET to .env (see README).');
  }

  const allowedUsers = getAllowedUsers();
  if (allowedUsers.length === 0) {
    console.warn('DASHBOARD_ALLOWED_USERS is empty in .env: nobody can log in to the dashboard.');
  }
  const isAllowed = (login) => allowedUsers.includes(login.toLowerCase());

  // On every request: someone who was removed from the list is logged out right away.
  app.use((req, res, next) => {
    if (req.session.user && !isAllowed(req.session.user.login)) {
      console.log(`Logged out ${req.session.user.login}: no longer in DASHBOARD_ALLOWED_USERS.`);
      delete req.session.user;
    }
    next();
  });

  // Step 1: send the browser to Twitch.
  app.get('/auth/twitch', (req, res) => {
    if (!isConfigured) {
      return res.status(503).send('Twitch login is not set up yet. Add TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET to .env (see README).');
    }
    // A random "state" value proves later that the callback belongs to a login we started.
    const state = crypto.randomBytes(16).toString('hex');
    req.session.oauthState = state;

    const url = new URL(TWITCH_AUTHORIZE_URL);
    url.search = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      response_type: 'code',
      scope: '', // No extra permissions: we only need to know who is logging in.
      state,
    });
    res.redirect(url.toString());
  });

  // Steps 2 to 4: Twitch sends the browser back here.
  app.get('/auth/twitch/callback', async (req, res) => {
    const { code, state, error } = req.query;
    const expectedState = req.session.oauthState;
    delete req.session.oauthState;

    if (error) {
      return res.status(400).send('Login was cancelled on Twitch. <a href="/">Back to the dashboard</a>');
    }
    if (!state || state !== expectedState) {
      return res.status(400).send('Login failed: invalid state. Please try again. <a href="/">Back to the dashboard</a>');
    }

    let user;
    try {
      const accessToken = await exchangeCodeForToken(config, code);
      user = await fetchTwitchUser(config, accessToken);
    } catch (err) {
      console.error('Twitch login failed:', err.message);
      return res.status(502).send('Login failed while talking to Twitch. <a href="/">Back to the dashboard</a>');
    }

    // Only accounts on the allowed list get in.
    if (!isAllowed(user.login)) {
      console.warn(`Login refused for ${user.login}: not in DASHBOARD_ALLOWED_USERS.`);
      return res.status(403).send('This Twitch account is not allowed to use this dashboard. <a href="/">Back to the dashboard</a>');
    }

    // Where to go after logging in (set by pages that need a login, like the profile page).
    const returnTo = req.session.returnTo || '/';

    // Start a fresh session on login (prevents reusing a session from before login).
    req.session.regenerate((err) => {
      if (err) return res.status(500).send('Could not start a session.');
      req.session.user = user;
      console.log(`Logged in: ${user.login}`);
      res.redirect(returnTo);
    });
  });

  // Log out: throw the session away.
  app.post('/auth/logout', (req, res) => {
    req.session.destroy(() => {
      res.clearCookie('kjeldbot.sid');
      res.redirect('/');
    });
  });
}

module.exports = { setupAuth };
