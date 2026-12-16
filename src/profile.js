// Profile page: /<username>/ shows the Twitch profile of the logged-in user.
//
// - Not logged in: go to the Twitch login, then come back here.
// - Logged in as someone else, or not a valid name: the normal 404 page.
//   (So nobody can find out which accounts have used the dashboard.)

const { renderView } = require('./renderView');

// Twitch usernames: 4 to 25 letters, digits or underscores.
const USERNAME_PATTERN = /^[a-zA-Z0-9_]{4,25}$/;

const BROADCASTER_TYPES = { '': 'Regular', affiliate: 'Affiliate', partner: 'Partner' };

function setupProfile(app, { version, liveReloadScript }) {
  app.get('/:username', (req, res, next) => {
    const username = req.params.username.toLowerCase();

    // Not a possible Twitch name: let the 404 handler answer.
    if (!USERNAME_PATTERN.test(username)) return next();

    const user = req.session.user;
    if (!user) {
      // Remember this page, so the login comes back here afterwards.
      req.session.returnTo = `/${username}/`;
      return res.redirect('/auth/twitch');
    }

    // Only your own profile is visible.
    if (user.login !== username) return next();

    res.send(renderView('profile.html', {
      version,
      liveReload: liveReloadScript,
      displayName: user.displayName,
      login: user.login,
      // Sessions from before this page existed lack these fields: log in again to fill them.
      profileImageUrl: user.profileImageUrl || '',
      description: user.description || 'No bio set on Twitch.',
      broadcasterType: BROADCASTER_TYPES[user.broadcasterType] || 'Unknown',
      createdAt: user.createdAt
        ? new Date(user.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
        : 'Unknown',
    }));
  });
}

module.exports = { setupProfile };
