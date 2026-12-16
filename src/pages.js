// All pages of the website. Every page uses the shared layout (see src/layout.js) with
// its own content from src/views/pages/.
//
//   /                     logged out: welcome. Logged in: the bot in your channel
//   /admin                bot admins: bot account, start/stop, all channels
//   /<username>/          your profile
//   /<username>/commands  your commands. For everyone else: a read-only list (public,
//                         because !commands posts this link in chat)
//   /<username>/chat      your chat, and saying something as the bot
//   anything else         404 page; a crash shows the 500 page
//
// Pages under /<username>/ are only for that user: logged out you go to the login
// first, and someone else's name gives the 404 page (not 403: that would tell anyone
// which accounts use the dashboard).

const { isAdmin } = require('./access');
const { sendPage, sendError } = require('./layout');
const { escapeHtml } = require('./renderView');
const { findChannelByLogin } = require('./bot/channelStore');
const { listCommands } = require('./bot/commandStore');

// Twitch usernames: 4 to 25 letters, digits or underscores.
const USERNAME_PATTERN = /^[a-zA-Z0-9_]{4,25}$/;
const BROADCASTER_TYPES = { '': 'Regular', affiliate: 'Affiliate', partner: 'Partner' };

// Sends someone who is not logged in to the Twitch login, and back to `path` afterwards.
function loginFirst(req, res, path) {
  req.session.returnTo = path;
  res.redirect('/auth/twitch');
}

// Wraps a /:username/... page: only the user themselves gets to see it.
// subpath: '' for /<username>/, 'commands' for /<username>/commands, ...
function ownPage(subpath, render) {
  return (req, res, next) => {
    const username = req.params.username.toLowerCase();
    if (!USERNAME_PATTERN.test(username)) return next(); // Not a possible name: 404.
    const user = req.session.user;
    if (!user) return loginFirst(req, res, `/${username}/${subpath}`);
    if (user.login !== username) return next(); // Someone else's page: 404.
    render(req, res, user);
  };
}

function setupPages(app) {
  app.get('/', (req, res) => {
    const user = req.session.user;
    if (!user) return sendPage(req, res, { title: 'Welcome', view: 'welcome' });
    sendPage(req, res, { title: 'Dashboard', view: 'home', values: { displayName: user.displayName }, scripts: ['home'] });
  });

  // Keep /admin above the /:username routes: "admin" looks like a username too.
  app.get('/admin', (req, res) => {
    const user = req.session.user;
    if (!user) return loginFirst(req, res, '/admin');
    if (!isAdmin(user.login)) return sendError(req, res, 403, 'Only bot admins can open this page.');
    sendPage(req, res, { title: 'Bot admin', view: 'admin', scripts: ['admin'] });
  });

  app.get('/:username', ownPage('', (req, res, user) => {
    sendPage(req, res, {
      title: user.displayName,
      view: 'profile',
      values: {
        displayName: user.displayName,
        login: user.login,
        // Sessions from before the profile page lack these fields: log in again to fill them.
        profileImageUrl: user.profileImageUrl || '',
        description: user.description || 'No bio set on Twitch.',
        broadcasterType: BROADCASTER_TYPES[user.broadcasterType] || 'Unknown',
        createdAt: user.createdAt
          ? new Date(user.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
          : 'Unknown',
      },
    });
  }));

  // Your own commands: the editor. Anyone else: the read-only list of a channel the bot
  // is in (no login needed). A channel without the bot: 404.
  app.get('/:username/commands', (req, res, next) => {
    const username = req.params.username.toLowerCase();
    if (!USERNAME_PATTERN.test(username)) return next();

    const user = req.session.user;
    if (user && user.login === username) {
      return sendPage(req, res, { title: 'Commands', view: 'commands', scripts: ['commands'] });
    }

    const channel = findChannelByLogin(username);
    if (!channel) return next();

    const commands = listCommands(channel.id).filter((command) => command.enabled);
    const rows = commands.length
      ? commands.map((c) => `<tr><td>!${escapeHtml(c.name)}</td><td>${escapeHtml(c.response)}</td></tr>`).join('\n    ')
      : '<tr><td colspan="2">This channel has no commands yet.</td></tr>';
    // Not logged in: maybe it is the owner. Logged in as someone else: no edit link.
    const loginHint = user
      ? ''
      : `<p>Is this your channel? <a href="/auth/twitch?returnTo=${encodeURIComponent(`/${channel.login}/commands`)}">Log in</a> to edit the commands.</p>`;

    sendPage(req, res, {
      title: `${channel.displayName}'s commands`,
      view: 'commands-public',
      values: { displayName: channel.displayName, login: channel.login, rows, loginHint },
    });
  });

  app.get('/:username/chat', ownPage('chat', (req, res) => {
    sendPage(req, res, { title: 'Chat', view: 'chat', scripts: ['chat'] });
  }));

  // 404: Express only gets here when no route above matched.
  app.use((req, res) => sendError(req, res, 404));

  // 500: a page crashed. Express sends errors here (handlers with 4 arguments).
  // The details go to the terminal only: they can contain things visitors should not see.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error(`Error on ${req.method} ${req.originalUrl}:`, err);
    if (res.headersSent) return; // Part of the page was already sent: nothing more we can do.
    try {
      sendError(req, res, 500);
    } catch {
      // Even the error page failed (e.g. a broken layout file): plain text as a last resort.
      res.status(500).type('text').send('Something went wrong. Please try again later.');
    }
  });
}

module.exports = { setupPages };
