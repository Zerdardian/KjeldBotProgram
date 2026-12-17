// Sends pages in the shared layout (src/views/layout.html: menu, footer), and error
// pages. Used by src/pages.js and src/auth.js. index.js calls configureLayout() once
// at startup with the version and the live reload script.

const { renderView, escapeHtml } = require('./renderView');
const { isAdmin, isAllowed } = require('./access');

let settings = { version: '', liveReloadScript: '' };

function configureLayout({ version, liveReloadScript }) {
  settings = { version, liveReloadScript };
}

// "/Name/Commands/" and "/name/commands" are the same page: compare them like this.
const samePath = (a, b) => a.toLowerCase().replace(/\/+$/, '') === b.toLowerCase().replace(/\/+$/, '');

// The menu at the top of every page. currentPath: the page being shown, which gets
// aria-current="page" (screen readers announce it; the CSS highlights it).
function navHtml(user, currentPath) {
  if (!user) {
    return '<ul class="nav-links"><li><a class="button" href="/auth/twitch">Log in with Twitch</a></li></ul>';
  }
  const me = `/${user.login}`;
  // Someone who may only log in as a moderator of other channels has no channel pages.
  const ownChannel = isAllowed(user.login);
  const links = [
    [`${me}/`, 'Dashboard'],
    ...(ownChannel ? [
      [`${me}/commands`, 'Commands'],
      [`${me}/chat`, 'Chat'],
      [`${me}/moderators`, 'Moderators'],
    ] : []),
    [`${me}/profile`, 'Profile'],
    ...(isAdmin(user.login) ? [['/admin', 'Admin']] : []),
  ];
  // The page itself, or a page under it (/<you>/commands/discord is under Commands).
  // Not for Dashboard (/<you>/): every page of yours is under that one.
  const isCurrent = (href) => samePath(href, currentPath)
    || (href !== `${me}/` && currentPath.toLowerCase().startsWith(`${href.toLowerCase()}/`));
  const items = links.map(([href, label]) => {
    const current = isCurrent(href) ? ' aria-current="page"' : '';
    return `<li><a href="${escapeHtml(href)}"${current}>${label}</a></li>`;
  });
  return `<ul class="nav-links">${items.join('')}</ul>
          <form class="nav-account" method="post" action="/auth/logout">
            <span>Logged in as <strong>${escapeHtml(user.displayName)}</strong></span>
            <button type="submit" class="button button--secondary button--small">Log out</button>
          </form>`;
}

// The pages of a channel a moderator may open, as [path, label]: for the bar above
// someone else's channel pages.
const PAGE_PERMISSIONS = [
  ['', 'Dashboard', null],
  ['commands', 'Commands', ['commands', 'regulars']],
  ['chat', 'Chat', ['chat']],
];

// For a moderator on someone else's channel page: a bar saying whose channel this is,
// with links to the pages of that channel they may open. '' on your own pages.
function channelBarHtml(access, currentPath) {
  if (!access || access.isOwner) return '';
  const base = `/${access.channel.login}`;
  const links = PAGE_PERMISSIONS
    .filter(([, , needs]) => !needs || needs.some((p) => access.permissions.includes(p)))
    .map(([sub, label]) => {
      const href = `${base}/${sub}`;
      const current = samePath(href, currentPath) || (sub && currentPath.toLowerCase().startsWith(`${href}/`))
        ? ' aria-current="page"' : '';
      return `<li><a href="${escapeHtml(href)}"${current}>${label}</a></li>`;
    });
  return `<nav class="channel-bar" aria-label="${escapeHtml(access.channel.displayName)}'s channel">
        <p>You are helping manage <strong>${escapeHtml(access.channel.displayName)}</strong>'s channel</p>
        <ul class="channel-bar__links">${links.join('')}</ul>
      </nav>`;
}

// Sends a page: the layout, with the content of src/views/pages/<view>.html.
// scripts: browser scripts from src/public/js/ for this page (common.js comes first).
// access: for a channel page, what the user may do there (see src/channelAccess.js).
//   The page's scripts then send their API requests for that channel.
function sendPage(req, res, { title, view, values = {}, scripts = [], status = 200, access = null }) {
  const scriptTags = (scripts.length ? ['common', ...scripts] : [])
    .map((name) => `<script src="/js/${name}.js"></script>`)
    .join('\n    ');
  res.status(status).send(renderView('layout.html', {
    title,
    version: settings.version,
    nav: navHtml(req.session && req.session.user, req.path),
    content: renderView(`pages/${view}.html`, values),
    channel: access ? access.channel.login : '',
    channelBar: channelBarHtml(access, req.path),
    scripts: scriptTags,
    liveReload: settings.liveReloadScript,
  }));
}

// The error pages the site uses, with a default text for each.
const ERRORS = {
  400: { title: 'Something went wrong with the request', message: 'Please try again.' },
  403: { title: 'No access', message: 'Your account does not have access to this page.' },
  404: { title: 'Page not found', message: 'This page does not exist.' },
  500: {
    title: 'Something went wrong',
    message: 'This is a problem on our side, not yours. Please try again later.',
  },
  502: { title: 'Twitch is not responding', message: 'We could not reach Twitch. Please try again in a moment.' },
  503: { title: 'Not available yet', message: 'This part of KjeldBot is not set up yet.' },
};

// Sends an error page. message: optional text instead of the default one.
function sendError(req, res, status, message) {
  const error = ERRORS[status] || ERRORS[500];
  sendPage(req, res, {
    title: error.title,
    view: 'error',
    status,
    values: { code: status, title: error.title, message: message || error.message },
  });
}

module.exports = { configureLayout, sendPage, sendError };
