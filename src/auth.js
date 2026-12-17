// Logging in with Twitch (OAuth "authorization code" flow). Used for three things:
//
// - Dashboard login (/auth/twitch): who is using the dashboard. Asks for no permissions.
// - Streamer permissions (/auth/streamer): right after logging in, someone with their
//   own channel is sent to Twitch once more, to let the bot read followers, subs, goals
//   and the like with their login (see src/streamerTokens.js). Only asked again when
//   permissions are missing. Moderators are never asked.
// - Bot account (/auth/bot, admins only): the one account the bot chats with in every
//   channel. Asks for chat permissions and saves its tokens in the database.
//
// All go the same way:
// 1. Send the browser to Twitch to approve.
// 2. Twitch sends it back to /auth/twitch/callback?code=...
// 3. The server swaps that code for tokens and asks Twitch which account it is.

const crypto = require('crypto');
const { exchangeCode, getOwnUser, revokeToken } = require('./twitch');
const { loadToken, saveToken, clearToken } = require('./bot/tokenStore');
const bot = require('./bot/bot');
const { isAdmin, isAllowed, warnIfNobodyCanLogIn } = require('./access');
const streamerTokens = require('./streamerTokens');
const { canLogIn } = require('./channelAccess');
const { rememberUser } = require('./moderatorStore');
const { getKey } = require('./secrets');

const TWITCH_AUTHORIZE_URL = 'https://id.twitch.tv/oauth2/authorize';

// Permissions the bot account needs: read chat, send chat messages, user:bot: chat
// as a "chat bot", which keeps replies in the streamer's own chat during Shared Chat,
// moderator:read:followers: see who follows a channel it moderates (!followage), and
// deleting messages and timeouts in channels it moderates (moderation filters).
const BOT_SCOPES = [
  'user:read:chat', 'user:write:chat', 'user:bot', 'moderator:read:followers',
  'moderator:manage:chat_messages', 'moderator:manage:banned_users',
];

const { sendError } = require('./layout');

function setupAuth(app, port) {
  // Must match the "OAuth Redirect URL" of your app on dev.twitch.tv exactly.
  const redirectUri = process.env.TWITCH_REDIRECT_URI || `http://localhost:${port}/auth/twitch/callback`;
  const isConfigured = Boolean(process.env.TWITCH_CLIENT_ID && process.env.TWITCH_CLIENT_SECRET);
  if (!isConfigured) {
    console.warn('Twitch login is not set up: add TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET to .env (see README).');
  }

  warnIfNobodyCanLogIn();

  // The bot account's tokens are encrypted with TOKEN_ENCRYPTION_KEY (see src/secrets.js).
  let encryptionReady = true;
  try {
    getKey();
  } catch (err) {
    encryptionReady = false;
    console.warn(`${err.message} Until then, the bot account cannot be connected.`);
  }

  // On every request: someone who was removed from the lists (and is no moderator
  // anywhere either) is logged out right away.
  app.use((req, res, next) => {
    if (req.session.user && !canLogIn(req.session.user)) {
      console.log(`Logged out ${req.session.user.login}: no longer in DASHBOARD_ALLOWED_USERS or BOT_ADMINS, and no moderator anywhere.`);
      delete req.session.user;
    }
    next();
  });

  // Step 1 for both flows: send the browser to Twitch.
  // purpose: 'login' or 'bot'. extra: more settings for Twitch's login page.
  function redirectToTwitch(req, res, purpose, scopes, extra = {}) {
    if (!isConfigured) {
      return sendError(req, res, 503, 'Logging in with Twitch is not set up yet. '
        + 'An admin needs to add TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET to .env (see the README).');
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
  // ?returnTo=/some/page: where to go after logging in. Only addresses on this site
  // (starting with one "/"), so a link can never send someone to another website.
  app.get('/auth/twitch', (req, res) => {
    const { returnTo } = req.query;
    if (typeof returnTo === 'string' && /^\/[a-zA-Z0-9_/-]*$/.test(returnTo) && !returnTo.startsWith('//')) {
      req.session.returnTo = returnTo;
    }
    redirectToTwitch(req, res, 'login', []);
  });

  // Streamer permissions: for someone logged in with their own channel.
  app.get('/auth/streamer', (req, res) => {
    const { user } = req.session;
    if (!user) return res.redirect('/auth/twitch');
    if (!isAllowed(user.login)) return sendError(req, res, 403, 'Only streamers with their own channel can give the bot permissions.');
    if (!encryptionReady) {
      return sendError(req, res, 503, 'Set TOKEN_ENCRYPTION_KEY in .env first (see .env.example) and restart the server.');
    }
    redirectToTwitch(req, res, 'streamer', streamerTokens.STREAMER_SCOPES);
  });

  // Takes the streamer permissions back.
  app.post('/auth/streamer/disconnect', async (req, res) => {
    const { user } = req.session;
    if (!user) return sendError(req, res, 401, 'Log in first.');
    await streamerTokens.remove(user.id);
    console.log(`Streamer permissions removed by ${user.login}`);
    res.redirect(`/${user.login}/settings`);
  });

  // Bot account: admins only.
  // force_verify makes Twitch show its approve screen, with a "not you?" link,
  // so you can pick the bot account instead of the account you are logged in with.
  app.get('/auth/bot', (req, res) => {
    if (!req.session.user || !isAdmin(req.session.user.login)) {
      return sendError(req, res, 403, 'Only bot admins can connect the bot account.');
    }
    redirectToTwitch(req, res, 'bot', BOT_SCOPES, { force_verify: 'true' });
  });

  // Steps 2 and 3: Twitch sends the browser back here.
  app.get('/auth/twitch/callback', async (req, res) => {
    const { code, state, error } = req.query;
    const expectedState = req.session.oauthState;
    const purpose = req.session.oauthPurpose;
    delete req.session.oauthState;
    delete req.session.oauthPurpose;

    // Said no to the streamer permissions: stay logged in, without them. The dashboard
    // shows what is missing and can ask again.
    if (error && purpose === 'streamer' && req.session.user) {
      console.log(`${req.session.user.login} did not give the streamer permissions`);
      return res.redirect(takeReturnTo(req));
    }
    if (error) return sendError(req, res, 400, 'The login was cancelled on Twitch. You can try again any time.');
    if (!state || state !== expectedState) {
      return sendError(req, res, 400, 'This login link is not valid (anymore). Please log in again.');
    }

    let tokens;
    let account;
    try {
      tokens = await exchangeCode(code, redirectUri);
      account = await getOwnUser(tokens.access_token);
    } catch (err) {
      console.error('Twitch login failed:', err.message);
      return sendError(req, res, 502, 'Logging in failed while talking to Twitch. Please try again in a moment.');
    }

    if (purpose === 'bot') return finishBotConnect(req, res, tokens, account);
    if (purpose === 'streamer') return finishStreamer(req, res, tokens, account);
    return finishLogin(req, res, account);
  });

  function finishLogin(req, res, user) {
    // Saves the Twitch id of a moderator who was added by name, and follows renames.
    rememberUser(user);

    // Only accounts on the allowed list, and moderators of a channel, get in.
    if (!canLogIn(user)) {
      console.warn(`Login refused for ${user.login}: not in DASHBOARD_ALLOWED_USERS or BOT_ADMINS, and no moderator anywhere.`);
      return sendError(req, res, 403, `The Twitch account ${user.displayName} does not have access to KjeldBot yet.`);
    }

    // Where to go after logging in (set by pages that need a login, like the profile
    // page). Otherwise: your dashboard.
    const returnTo = req.session.returnTo || `/${user.login}/`;

    // Start a fresh session on login (prevents reusing a session from before login).
    req.session.regenerate((err) => {
      if (err) {
        console.error('Could not start a session:', err);
        return sendError(req, res, 500);
      }
      req.session.user = user;
      console.log(`Logged in: ${user.login}`);
      // A streamer without (all) the permissions: ask Twitch for them first.
      if (isAllowed(user.login) && encryptionReady && !streamerTokens.hasAll(user.id)) {
        req.session.returnTo = returnTo;
        return res.redirect('/auth/streamer');
      }
      res.redirect(returnTo);
    });
  }

  // Where to go after the streamer permissions, and forget it.
  function takeReturnTo(req) {
    const returnTo = req.session.returnTo || `/${req.session.user.login}/`;
    delete req.session.returnTo;
    return returnTo;
  }

  function finishStreamer(req, res, tokens, account) {
    const { user } = req.session;
    if (!user) return sendError(req, res, 401, 'Log in first.');
    // Twitch uses the account the browser is logged in with there; it must be the same.
    if (account.id !== user.id) {
      return sendError(req, res, 400, `Twitch gave permissions for ${account.displayName}, but you are logged in here as `
        + `${user.displayName}. Log out on Twitch, log in there as ${user.displayName}, and try again.`);
    }
    streamerTokens.save(user, tokens);
    console.log(`Streamer permissions given by ${user.login}: ${(tokens.scope || []).join(', ') || 'none'}`);
    res.redirect(takeReturnTo(req));
  }

  async function finishBotConnect(req, res, tokens, account) {
    if (!req.session.user || !isAdmin(req.session.user.login)) {
      return sendError(req, res, 403, 'Only bot admins can connect the bot account.');
    }
    if (!encryptionReady) {
      return sendError(req, res, 503,
        'Set TOKEN_ENCRYPTION_KEY in .env first (see .env.example), restart the server, and connect again.');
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
    res.redirect('/admin');
  }

  // Disconnect the bot account: stop the bot, tell Twitch to cancel its token, forget it.
  app.post('/auth/bot/disconnect', async (req, res) => {
    if (!req.session.user || !isAdmin(req.session.user.login)) {
      return sendError(req, res, 403, 'Only bot admins can disconnect the bot account.');
    }
    bot.stop();
    const saved = loadToken();
    if (saved) await revokeToken(saved.accessToken).catch(() => {});
    clearToken();
    console.log(`Bot account disconnected by ${req.session.user.login}`);
    res.redirect('/admin');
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
