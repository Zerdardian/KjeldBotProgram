// Sends pages in the shared layout (src/views/layout.html: menu, footer), and error
// pages. Used by src/pages.js and src/auth.js. index.js calls configureLayout() once
// at startup with the version and the live reload script.

const { renderView, escapeHtml } = require('./renderView');
const { isAdmin } = require('./access');

let settings = { version: '', liveReloadScript: '' };

function configureLayout({ version, liveReloadScript }) {
  settings = { version, liveReloadScript };
}

// The menu at the top of every page.
function navHtml(user) {
  if (!user) return '<a href="/">KjeldBot</a> | <a href="/auth/twitch">Log in with Twitch</a>';
  const me = `/${escapeHtml(user.login)}`;
  const links = [
    '<a href="/">Dashboard</a>',
    `<a href="${me}/commands">Commands</a>`,
    `<a href="${me}/chat">Chat</a>`,
    `<a href="${me}/">Profile</a>`,
    ...(isAdmin(user.login) ? ['<a href="/admin">Admin</a>'] : []),
  ];
  return `${links.join(' | ')}
      <form method="post" action="/auth/logout" style="display: inline">
        | Logged in as <strong>${escapeHtml(user.displayName)}</strong>
        <button type="submit">Log out</button>
      </form>`;
}

// Sends a page: the layout, with the content of src/views/pages/<view>.html.
// scripts: browser scripts from src/public/js/ for this page (common.js comes first).
function sendPage(req, res, { title, view, values = {}, scripts = [], status = 200 }) {
  const scriptTags = (scripts.length ? ['common', ...scripts] : [])
    .map((name) => `<script src="/js/${name}.js"></script>`)
    .join('\n    ');
  res.status(status).send(renderView('layout.html', {
    title,
    version: settings.version,
    nav: navHtml(req.session && req.session.user),
    content: renderView(`pages/${view}.html`, values),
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
