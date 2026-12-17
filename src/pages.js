// All pages of the website. Every page uses the shared layout (see src/layout.js) with
// its own content from src/views/pages/.
//
//   /                     main page: what KjeldBot can do (for everyone)
//   /admin                bot admins: bot account, start/stop, all channels, allowed accounts
//   /<username>/          your dashboard: the stream, the bot, counters, recent events, ...
//   /<username>/settings  adding/removing the bot, Shared Chat, time zone, bot permissions
//   /<username>/profile   your Twitch profile
//   /<username>/commands  your commands. For everyone else: a read-only list (public,
//                         because !commands posts this link in chat)
//   /<username>/commands/<name>  one of your commands: text, cooldown, who, keywords
//   /<username>/counters  your counters (!deaths, {counter:deaths})
//   /<username>/quotes    your quotes. For everyone else: a read-only list
//   /<username>/moderation  moderation: the filters at a glance, and what the bot did
//   /<username>/moderation/<filter>  one filter's settings (links, caps, words, emotes)
//   /<username>/chat      your chat, and saying something as the bot
//   /<username>/events    what the bot says on follows, subs, raids and bits; Discord
//                         post when the stream starts
//   /<username>/moderators  who may help manage your channel on the dashboard
//   anything else         404 page; a crash shows the 500 page
//
// Pages under /<username>/ are for that user, and for the dashboard moderators they
// picked, as far as their permissions go (see src/channelAccess.js). Logged out you go
// to the login first; without access you get the 404 page (not 403: that would tell
// anyone which accounts use the dashboard).

const { isAdmin, isAllowed } = require('./access');
const { accessTo, allows } = require('./channelAccess');
const moderators = require('./moderatorStore');
const { sendPage, sendError, twitchLoginButton } = require('./layout');
const { escapeHtml } = require('./renderView');
const { findChannelByLogin } = require('./bot/channelStore');
const { loadToken } = require('./bot/tokenStore');
const moderationStore = require('./bot/moderationStore');
const { listCommands, getCommand, normalizeName } = require('./bot/commandStore');
const { listBuiltins, getBuiltin } = require('./bot/builtinCommands');
const { listQuotes } = require('./bot/quoteStore');

// Twitch usernames: 4 to 25 letters, digits or underscores.
const USERNAME_PATTERN = /^[a-zA-Z0-9_]{4,25}$/;
const BROADCASTER_TYPES = { '': 'Regular', affiliate: 'Affiliate', partner: 'Partner' };

// Who can use a command, for viewers: ['everyone'] -> "Everyone", ['vip'] -> "VIPs".
const GROUP_NAMES = { subscriber: 'Subscribers', regular: 'Regulars', vip: 'VIPs', moderator: 'Moderators' };
function whoCanUse(allowed) {
  if (allowed.includes('everyone')) return 'Everyone';
  if (allowed.length === 0) return 'Only the streamer';
  return allowed.map((group) => GROUP_NAMES[group] || group).join(', ');
}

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

// Wraps a channel page: for the streamer, and for their moderators with `need` (see
// allows() in src/channelAccess.js). render(req, res, user, access).
function channelPage(subpath, need, render) {
  return (req, res, next) => {
    const username = req.params.username.toLowerCase();
    if (!USERNAME_PATTERN.test(username)) return next(); // Not a possible name: 404.
    const user = req.session.user;
    if (!user) return loginFirst(req, res, `/${username}/${subpath}`);
    const access = accessTo(user, username);
    if (!allows(access, need)) return next(); // No access: 404.
    render(req, res, user, access);
  };
}

// "also !dc, !disc" under a command's name on the public list ('' without aliases).
const aliasesHtml = (aliases) => (aliases.length
  ? `<span class="command-aliases">also ${aliases.map((a) => `!${escapeHtml(a)}`).join(', ')}</span>` : '');

// "your channel" for the streamer, "Kjeld's channel" for a moderator.
const channelName = (access) => (access.isOwner ? 'your channel' : `${access.channel.displayName}'s channel`);

// The "Channels you help manage" list on your dashboard. '' if there are none.
function managedChannelsHtml(user) {
  const channels = moderators.channelsFor(user);
  if (channels.length === 0) return '';
  const items = channels.map((channel) => {
    const what = channel.permissions.map((p) => moderators.PERMISSION_LABELS[p]).join(', ') || 'nothing yet';
    return `<li><a href="/${escapeHtml(channel.login)}/"><strong>${escapeHtml(channel.displayName)}</strong></a>`
      + ` <span class="muted">(${escapeHtml(what)})</span></li>`;
  });
  return `<section class="card">
  <h2>Channels you help manage</h2>
  <ul class="list">${items.join('')}</ul>
</section>`;
}

function setupPages(app) {
  // The main page: what KjeldBot can do. The same for everyone, only the button differs.
  app.get('/', (req, res) => {
    const user = req.session.user;
    const action = user
      ? `<a class="button" href="/${escapeHtml(user.login)}/">Go to your dashboard</a>`
      : twitchLoginButton();
    sendPage(req, res, { title: 'KjeldBot', view: 'welcome', values: { action } });
  });

  // Keep /admin above the /:username routes: "admin" looks like a username too.
  app.get('/admin', (req, res) => {
    const user = req.session.user;
    if (!user) return loginFirst(req, res, '/admin');
    if (!isAdmin(user.login)) return sendError(req, res, 403, 'Only bot admins can open this page.');
    sendPage(req, res, { title: 'Bot admin', view: 'admin', scripts: ['admin'] });
  });

  app.get('/:username', (req, res, next) => {
    const user = req.session.user;
    // Your own page when you can only log in as someone's moderator: just the channels
    // you help manage.
    if (user && user.login === req.params.username.toLowerCase() && !isAllowed(user.login)) {
      return sendPage(req, res, {
        title: 'Dashboard',
        view: 'home-moderator',
        values: {
          displayName: user.displayName,
          managedChannels: managedChannelsHtml(user)
            || '<p class="card">You do not help manage any channel (anymore).</p>',
        },
      });
    }
    channelPage('', 'any', (req2, res2, user2, access) => {
      sendPage(req2, res2, {
        title: access.isOwner ? 'Dashboard' : `${access.channel.displayName}'s channel`,
        view: 'home',
        values: {
          heading: access.isOwner ? `Welcome, ${user2.displayName}` : `${access.channel.displayName}'s channel`,
          channelName: channelName(access),
          login: access.channel.login,
          managedChannels: access.isOwner ? managedChannelsHtml(user2) : '',
        },
        scripts: ['home'],
        access,
      });
    })(req, res, next);
  });

  app.get('/:username/profile', ownPage('profile', (req, res, user) => {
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

    // The streamer, or a moderator who may manage commands or regulars: the editor,
    // with only the parts they may use.
    const user = req.session.user;
    const access = accessTo(user, username);
    if (allows(access, ['commands', 'regulars'])) {
      const hiddenUnless = (permission) => (allows(access, permission) ? '' : 'hidden');
      return sendPage(req, res, {
        title: access.isOwner ? 'Commands' : `${access.channel.displayName}'s commands`,
        view: 'commands',
        values: {
          channelName: channelName(access),
          commandsHidden: hiddenUnless('commands'),
          regularsHidden: hiddenUnless('regulars'),
        },
        scripts: ['commands'],
        access,
      });
    }

    const channel = findChannelByLogin(username);
    if (!channel) return next();

    const commands = listCommands(channel.id).filter((command) => command.enabled);
    const rows = commands.length
      ? commands.map((c) => `<tr><td class="command-name">!${escapeHtml(c.name)}${aliasesHtml(c.aliases)}</td><td>${escapeHtml(c.response)}</td>`
        + `<td>${escapeHtml(whoCanUse(c.allowed))}</td></tr>`).join('\n        ')
      : '<tr><td colspan="3" class="muted">This channel has no commands yet.</td></tr>';
    const enabledBuiltins = listBuiltins(channel.id).filter((builtin) => builtin.enabled);
    const builtinRows = enabledBuiltins.length
      ? enabledBuiltins.map((b) => `<tr><td class="command-name">${escapeHtml(b.usage)}${aliasesHtml(b.aliases)}</td><td>${escapeHtml(b.does)}</td>`
        + `<td>${escapeHtml(whoCanUse(b.allowed))}</td></tr>`).join('\n        ')
      : '<tr><td colspan="3" class="muted">All built-in commands are off in this channel.</td></tr>';
    // Not logged in: maybe it is the owner. Logged in as someone else: no edit link.
    const loginHint = user
      ? ''
      : `<p class="muted">Is this your channel? <a href="/auth/twitch?returnTo=${encodeURIComponent(`/${channel.login}/commands`)}">Log in</a> to edit the commands.</p>`;

    sendPage(req, res, {
      title: `${channel.displayName}'s commands`,
      view: 'commands-public',
      values: { displayName: channel.displayName, login: channel.login, rows, builtinRows, loginHint },
    });
  });

  // One command's settings: text, on/off, cooldown, who can use it, keywords.
  // The name is without "!": /<username>/commands/!discord goes on to .../discord.
  app.get('/:username/commands/:name', (req, res, next) => {
    const { username, name: rawName } = req.params;
    if (rawName.startsWith('!')) {
      return res.redirect(`/${encodeURIComponent(username.toLowerCase())}/commands/${encodeURIComponent(rawName.replace(/^!+/, ''))}`);
    }
    let name;
    try {
      name = normalizeName(rawName);
    } catch {
      return next(); // Not a possible command name: 404.
    }
    channelPage(`commands/${name}`, 'commands', (req2, res2, user, access) => {
      // A built-in command (fixed text), or one of the channel's custom commands.
      const kind = getBuiltin(name) ? 'builtin' : 'custom';
      if (kind === 'custom' && !getCommand(access.channel.id, name)) {
        return sendError(req2, res2, 404, `Command !${name} does not exist.`);
      }
      sendPage(req2, res2, {
        title: `!${name}`,
        view: 'command',
        values: { name, login: access.channel.login, kind },
        scripts: ['command'],
        access,
      });
    })(req, res, next);
  });

  app.get('/:username/counters', channelPage('counters', 'counters', (req, res, user, access) => {
    sendPage(req, res, {
      title: access.isOwner ? 'Counters' : `${access.channel.displayName}'s counters`,
      view: 'counters',
      values: { channelName: channelName(access) },
      scripts: ['counters'],
      access,
    });
  }));

  // Your own quotes: the editor. Anyone else: the read-only list of a channel the bot
  // is in (no login needed). A channel without the bot: 404.
  app.get('/:username/quotes', (req, res, next) => {
    const username = req.params.username.toLowerCase();
    if (!USERNAME_PATTERN.test(username)) return next();
    const user = req.session.user;
    const access = accessTo(user, username);
    if (allows(access, 'quotes')) {
      return sendPage(req, res, {
        title: access.isOwner ? 'Quotes' : `${access.channel.displayName}'s quotes`,
        view: 'quotes',
        values: { channelName: channelName(access) },
        scripts: ['quotes'],
        access,
      });
    }

    const channel = findChannelByLogin(username);
    if (!channel) return next();
    const day = (sqlTime) => new Date(`${sqlTime.replace(' ', 'T')}Z`)
      .toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    const quotes = listQuotes(channel.id);
    const rows = quotes.length
      ? quotes.map((q) => `<tr><td>#${q.number}</td><td>"${escapeHtml(q.text)}"</td><td>${escapeHtml(q.game || '-')}</td>`
        + `<td>${escapeHtml(day(q.addedAt))}</td></tr>`).join('\n        ')
      : '<tr><td colspan="4" class="muted">This channel has no quotes yet.</td></tr>';
    const loginHint = user
      ? ''
      : `<p class="muted">Is this your channel? <a href="/auth/twitch?returnTo=${encodeURIComponent(`/${channel.login}/quotes`)}">Log in</a> to edit the quotes.</p>`;
    sendPage(req, res, {
      title: `${channel.displayName}'s quotes`,
      view: 'quotes-public',
      values: { displayName: channel.displayName, login: channel.login, rows, loginHint },
    });
  });

  app.get('/:username/settings', channelPage('settings', 'settings', (req, res, user, access) => {
    sendPage(req, res, {
      title: access.isOwner ? 'Settings' : `${access.channel.displayName}'s settings`,
      view: 'settings',
      values: { channelName: channelName(access), login: access.channel.login },
      scripts: ['settings'],
      access,
    });
  }));

  app.get('/:username/moderation', channelPage('moderation', 'moderation', (req, res, user, access) => {
    sendPage(req, res, {
      title: access.isOwner ? 'Moderation' : `${access.channel.displayName}'s moderation`,
      view: 'moderation',
      values: { channelName: channelName(access), login: access.channel.login, botName: loadToken()?.botLogin || 'yourbot' },
      scripts: ['moderation'],
      access,
    });
  }));

  app.get('/:username/moderation/:type', (req, res, next) => {
    const type = req.params.type.toLowerCase();
    if (!moderationStore.FILTERS[type]) return next(); // Not a filter: 404.
    channelPage(`moderation/${type}`, 'moderation', (req2, res2, user, access) => {
      const filter = moderationStore.FILTERS[type];
      sendPage(req2, res2, {
        title: access.isOwner ? `${filter.label} filter` : `${access.channel.displayName}'s ${filter.label.toLowerCase()} filter`,
        view: 'moderation-filter',
        values: { type, label: filter.label, does: filter.does, login: access.channel.login, channelName: channelName(access) },
        scripts: ['moderation'],
        access,
      });
    })(req, res, next);
  });

  app.get('/:username/chat', channelPage('chat', 'chat', (req, res, user, access) => {
    sendPage(req, res, {
      title: access.isOwner ? 'Chat' : `${access.channel.displayName}'s chat`,
      view: 'chat',
      values: { login: access.channel.login, channelName: channelName(access) },
      scripts: ['chat'],
      access,
    });
  }));

  app.get('/:username/events', channelPage('events', 'settings', (req, res, user, access) => {
    sendPage(req, res, {
      title: access.isOwner ? 'Events' : `${access.channel.displayName}'s events`,
      view: 'events',
      values: { channelName: channelName(access), botName: loadToken()?.botLogin || 'yourbot' },
      scripts: ['events'],
      access,
    });
  }));

  app.get('/:username/moderators', channelPage('moderators', 'owner', (req, res, user, access) => {
    const boxes = moderators.PERMISSIONS.map((p) => `<label class="checkbox"><input type="checkbox" name="permission" value="${p}"`
      + `${moderators.DEFAULT_PERMISSIONS.includes(p) ? ' checked' : ''}> ${moderators.PERMISSION_LABELS[p]}</label>`).join('\n        ');
    sendPage(req, res, {
      title: 'Moderators',
      view: 'moderators',
      values: { permissionBoxes: boxes },
      scripts: ['moderators'],
      access,
    });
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
