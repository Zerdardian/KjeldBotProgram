// Logging in with Twitch (OAuth "authorization code" flow). Used for two things:
//
// - Dashboard login (/auth/twitch): who is using the dashboard. Asks for no permissions.
// - Bot account (/auth/bot, admins only): the one account the bot chats with in every
//   channel. Asks for chat permissions and saves its tokens in data/bot-token.json.
//
// Both go the same way:
// 1. Send the browser to Twitch to approve.
// 2. Twitch sends it back to /auth/twitch/callback?code=...
// 3. The server swaps that code for tokens and asks Twitch which account it is.

const crypto = require('crypto');
const { exchangeCode, getOwnUser, revokeToken } = require('./twitch');
const { loadToken, saveToken, clearToken } = require('./bot/tokenStore');
const bot = require('./bot/bot');
const { isAllowed, isAdmin, warnIfNobodyCanLogIn } = require('./access');

const TWITCH_AUTHORIZE_URL = 'https://id.twitch.tv/oauth2/authorize';

// Permissions the bot account needs: read chat and send chat messages.
const BOT_SCOPES = ['user:read:chat', 'user:write:chat'];

const backLink = '<a href="/">Back to the dashboard</a>';

function setupAuth(app, port) {
  // Must match the "OAuth Redirect URL" of your app on dev.twitch.tv exactly.
  const redirectUri = process.env.TWITCH_REDIRECT_URI || `http://localhost:${port}/auth/twitch/callback`;
  const isConfigured = Boolean(process.env.TWITCH_CLIENT_ID && process.env.TWITCH_CLIENT_SECRET);
  if (!isConfigured) {
    console.warn('Twitch login is not set up: add TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET to .env (see README).');
  }

  warnIfNobodyCanLogIn();

  // On every request: someone who was removed from the lists is logged out right away.
  app.use((req, res, next) => {
    if (req.session.user && !isAllowed(req.session.user.login)) {
      console.log(`Logged out ${req.session.user.login}: no longer in DASHBOARD_ALLOWED_USERS or BOT_ADMINS.`);
      delete req.session.user;
    }
    next();
  });

  // Step 1 for both flows: send the browser to Twitch.
  // purpose: 'login' or 'bot'. extra: more settings for Twitch's login page.
  function redirectToTwitch(req, res, purpose, scopes, extra = {}) {
    if (!isConfigured) {
      return res.status(503).send('Twitch login is not set up yet. Add TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET to .env (see README).');
    }
    // A random "state" value proves later that the callback belongs to a login we started.
    const state = crypto.randomBytes(16).toString('hex');
    req.session.oauthState = state;
    req.session.oauthPurpose = purpose;

    const url = new URL(TWITCH_AUTHORIZE_URL);
    url.search = new URLSearchParams({
      client_id: process.env.TWITCH_CLIENT_ID,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: scopes.join(' '),
      state,
      ...extra,
    });
    res.redirect(url.toString());
  }

  // Dashboard login: no extra permissions, we only need to know who is logging in.
  app.get('/auth/twitch', (req, res) => redirectToTwitch(req, res, 'login', []));

  // Bot account: admins only.
  // force_verify makes Twitch show its approve screen, with a "not you?" link,
  // so you can pick the bot account instead of the account you are logged in with.
  app.get('/auth/bot', (req, res) => {
    if (!req.session.user || !isAdmin(req.session.user.login)) return res.redirect('/');
    redirectToTwitch(req, res, 'bot', BOT_SCOPES, { force_verify: 'true' });
  });

  // Steps 2 and 3: Twitch sends the browser back here.
  app.get('/auth/twitch/callback', async (req, res) => {
    const { code, state, error } = req.query;
    const expectedState = req.session.oauthState;
    const purpose = req.session.oauthPurpose;
    delete req.session.oauthState;
    delete req.session.oauthPurpose;

    if (error) return res.status(400).send(`Login was cancelled on Twitch. ${backLink}`);
    if (!state || state !== expectedState) {
      return res.status(400).send(`Login failed: invalid state. Please try again. ${backLink}`);
    }

    let tokens;
    let account;
    try {
      tokens = await exchangeCode(code, redirectUri);
      account = await getOwnUser(tokens.access_token);
    } catch (err) {
      console.error('Twitch login failed:', err.message);
      return res.status(502).send(`Login failed while talking to Twitch. ${backLink}`);
    }

    if (purpose === 'bot') return finishBotConnect(req, res, tokens, account);
    return finishLogin(req, res, account);
  });

  function finishLogin(req, res, user) {
    // Only accounts on the allowed list get in.
    if (!isAllowed(user.login)) {
      console.warn(`Login refused for ${user.login}: not in DASHBOARD_ALLOWED_USERS or BOT_ADMINS.`);
      return res.status(403).send(`This Twitch account is not allowed to use this dashboard. ${backLink}`);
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
  }

  async function finishBotConnect(req, res, tokens, account) {
    if (!req.session.user || !isAdmin(req.session.user.login)) {
      return res.status(403).send(`Only bot admins can connect the bot account. ${backLink}`);
    }

    // Stop the bot with the old bot account first, if there was one.
    bot.stop();
    saveToken({
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      botId: account.id,
      botLogin: account.login,
    });
    console.log(`Bot account connected: ${account.login} (by ${req.session.user.login})`);
    await bot.start().catch((err) => console.error('Bot could not start:', err.message));
    res.redirect('/');
  }

  // Disconnect the bot account: stop the bot, tell Twitch to cancel its token, forget it.
  app.post('/auth/bot/disconnect', async (req, res) => {
    if (!req.session.user || !isAdmin(req.session.user.login)) return res.redirect('/');
    bot.stop();
    const saved = loadToken();
    if (saved) await revokeToken(saved.accessToken).catch(() => {});
    clearToken();
    console.log(`Bot account disconnected by ${req.session.user.login}`);
    res.redirect('/');
  });

  // Log out of the dashboard: throw the session away.
  app.post('/auth/logout', (req, res) => {
    req.session.destroy(() => {
      res.clearCookie('kjeldbot.sid');
      res.redirect('/');
    });
  });
}

module.exports = { setupAuth };
