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

// Twitch's logo (the "glitch"), for the "Log in with Twitch" buttons.
const TWITCH_LOGO = '<svg class="twitch-logo" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor">'
  + '<path d="M11.571 4.714h1.715v5.143H11.57zm4.715 0H18v5.143h-1.714zM6 0L1.714 4.286v15.428h5.143V24l4.286-4.286h3.428'
  + 'L22.286 12V0zm14.571 11.143l-3.428 3.428h-3.429l-3 3v-3H6.857V1.714h13.714Z"/></svg>';

// The "Log in with Twitch" button. Used in the menu, the footer and on the main page.
function twitchLoginButton(href = '/auth/twitch') {
  return `<a class="button button--twitch" href="${escapeHtml(href)}">${TWITCH_LOGO}Log in with Twitch</a>`;
}

// "Normal_User" -> "NU", "kjeld" -> "K": shown when there is no profile picture.
function initials(name) {
  const words = String(name).split(/[_\s-]+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[1][0] : String(name)[0] || '?';
  return letters.toUpperCase();
}

// A round profile picture. account: { displayName, profileImageUrl }. Sessions from before
// v0.6.0 have no picture: then the initials. size: 'small' (menu, channel bar) or 'large'.
// Only addresses from Twitch's own image server are used, anything else gets the initials.
function avatarHtml(account, size = 'small') {
  const url = account.profileImageUrl || '';
  if (/^https:\/\/static-cdn\.jtvnw\.net\//.test(url)) {
    return `<img class="avatar avatar--${size}" src="${escapeHtml(url)}" alt="">`;
  }
  return `<span class="avatar avatar--${size} avatar--initials" aria-hidden="true">${escapeHtml(initials(account.displayName))}</span>`;
}

// The logged-in account in the menu: your picture and name (a link to your profile),
// then Log out. On someone else's channel page (onOtherChannel): Exit instead, back to
// your own dashboard (Log out is then in the footer).
function accountHtml(user, onOtherChannel) {
  const me = `/${escapeHtml(user.login)}`;
  const who = `<a class="account" href="${me}/profile">
              ${avatarHtml(user)}
              <span class="account__text"><span class="account__label">Logged in as</span>
              <strong>${escapeHtml(user.displayName)}</strong></span>
            </a>`;
  const action = onOtherChannel
    ? `<a class="button button--small exit-button" href="${me}/" title="Back to your own dashboard">`
      + '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" '
      + 'stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>Exit</a>'
    : logoutButton();
  return `<div class="nav-account">${who}${action}</div>`;
}

const logoutButton = () => `<form class="logout-form" method="post" action="/auth/logout">
              <button type="submit" class="button button--secondary button--small">Log out</button>
            </form>`;

// The menu at the top of every page. currentPath: the page being shown, which gets
// aria-current="page" (screen readers announce it; the CSS highlights it).
// access: on a channel page, what the user may do there (see src/channelAccess.js).
function navHtml(user, currentPath, access) {
  if (!user) {
    return `<div class="nav-account nav-account--logged-out">${twitchLoginButton()}</div>`;
  }
  const me = `/${user.login}`;
  // Someone who may only log in as a moderator of other channels has no channel pages.
  const ownChannel = isAllowed(user.login);
  const links = [
    [`${me}/`, 'Dashboard'],
    ...(ownChannel ? [
      [`${me}/commands`, 'Commands'],
      [`${me}/counters`, 'Counters'],
      [`${me}/quotes`, 'Quotes'],
      [`${me}/moderation`, 'Moderation'],
      [`${me}/chat`, 'Chat'],
      [`${me}/events`, 'Events'],
      [`${me}/moderators`, 'Moderators'],
      [`${me}/settings`, 'Settings'],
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
  // A hamburger menu on the right: the button (your picture and ☰) opens a panel with
  // your account, the pages and Log out. <details> opens and closes without JavaScript;
  // /js/menu.js adds closing with Escape or a click next to it.
  return `<details class="menu">
          <summary class="menu__button" aria-label="Menu">
            ${avatarHtml(user)}
            <svg class="menu__icon" aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none"
                 stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
          </summary>
          <div class="menu__panel">
            ${accountHtml(user, Boolean(access && !access.isOwner))}
            <ul class="nav-links">${items.join('')}</ul>
          </div>
        </details>`;
}

// The footer of every page:
// - logged out: "Not logged in" and Log in with Twitch
// - your own pages: your picture, name and Twitch link, with Profile and Log out
// - someone else's channel page: that streamer's picture, name and Twitch link, what
//   you may do there, and your own name with Log out
// The version is always on the right.
function footerHtml(user, access) {
  const version = `<span class="site-footer__version">KjeldBot v${escapeHtml(settings.version)}</span>`;
  const twitchLink = (login) => `<a href="https://www.twitch.tv/${escapeHtml(login)}" rel="noopener">twitch.tv/${escapeHtml(login)}</a>`;
  const card = (avatar, label, name, extra = '') => `<div class="footer-account">
        ${avatar}
        <div class="footer-account__text">
          <span class="footer-account__label">${label}</span>
          ${name}
        </div>${extra}
      </div>`;

  if (!user) {
    const placeholder = '<span class="avatar avatar--large avatar--empty" aria-hidden="true"><svg width="22" height="22" '
      + 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
      + '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/></svg></span>';
    return card(placeholder, 'Not logged in', '<span>Log in to manage your channel</span>',
      `<div class="footer-account__actions">${twitchLoginButton()}</div>`) + version;
  }

  if (access && !access.isOwner) {
    const { channel } = access;
    const labels = {
      commands: 'Commands', regulars: 'Regulars', counters: 'Counters', quotes: 'Quotes', moderation: 'Moderation',
      chat: 'Chat', settings: 'Bot settings',
    };
    const what = access.permissions.map((p) => labels[p] || p).join(', ') || 'Nothing yet';
    const streamer = card(avatarHtml(channel, 'large'), 'Channel',
      `<strong>${escapeHtml(channel.displayName)}</strong>${twitchLink(channel.login)}`,
      `<div class="footer-account__access"><span class="footer-account__label">Your access</span><span>${escapeHtml(what)}</span></div>`);
    return `${streamer}
      <div class="site-footer__end">
        <span class="muted">Logged in as <strong>${escapeHtml(user.displayName)}</strong></span>
        ${logoutButton()}
        ${version}
      </div>`;
  }

  return card(avatarHtml(user, 'large'), 'Logged in as',
    `<strong>${escapeHtml(user.displayName)}</strong>${twitchLink(user.login)}`,
    `<div class="footer-account__actions">
          <a class="button button--secondary button--small" href="/${escapeHtml(user.login)}/profile">Profile</a>
          ${logoutButton()}
        </div>`) + version;
}

// The pages of a channel a moderator may open, as [path, label]: for the bar above
// someone else's channel pages.
const PAGE_PERMISSIONS = [
  ['', 'Dashboard', null],
  ['commands', 'Commands', ['commands', 'regulars']],
  ['counters', 'Counters', ['counters']],
  ['quotes', 'Quotes', ['quotes']],
  ['moderation', 'Moderation', ['moderation']],
  ['chat', 'Chat', ['chat']],
  ['events', 'Events', ['settings']],
  ['settings', 'Settings', ['settings']],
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
        <p class="channel-bar__who">${avatarHtml(access.channel)}
          <span>You are helping manage <strong>${escapeHtml(access.channel.displayName)}</strong>'s channel</span></p>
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
    nav: navHtml(req.session && req.session.user, req.path, access),
    footer: footerHtml(req.session && req.session.user, access),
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

module.exports = { configureLayout, sendPage, sendError, twitchLoginButton, avatarHtml };
