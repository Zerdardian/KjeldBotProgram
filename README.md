# KjeldBotProgram

A Twitch chat bot built with Node.js, controlled through a web dashboard powered by Express.js.

> 🚧 Early stage: the project is being set up step by step.

## Planned features

- Connect to Twitch chat and respond to commands
- Web dashboard (Express.js) to control the bot: start/stop, send messages, manage commands
- Configuration through environment variables (`.env`)

## Requirements

- [Node.js](https://nodejs.org/) 22 or newer
- A Twitch account for the bot

## Getting started

```bash
git clone https://github.com/Zerdardian/KjeldBotProgram.git
cd KjeldBotProgram
npm install
```

## Twitch login setup

The dashboard uses "Log in with Twitch". This needs a Twitch app, created once:

1. Go to https://dev.twitch.tv/console/apps and click **Register Your Application**.
2. Name: anything (for example `KjeldBot Dashboard`).
   OAuth Redirect URL: `http://localhost:3000/auth/twitch/callback`.
   Category: `Website Integration`. Client type: `Confidential`.
3. Copy `.env.example` to `.env`.
4. Put the app's **Client ID** in `TWITCH_CLIENT_ID`, click **New Secret** and put it in `TWITCH_CLIENT_SECRET`.
5. Fill `SESSION_SECRET` and `TOKEN_ENCRYPTION_KEY` each with their own random string:
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
6. Put your own Twitch name in `BOT_ADMINS`. Admins can log in and manage the bot itself.
7. Put the Twitch names of streamers who may use the bot in `DASHBOARD_ALLOWED_USERS`
   (separate names with commas). Only admins and these accounts can log in.

Restart the server after changing `.env`.

## Pages

| Page | What is there |
| --- | --- |
| `/` | main page for everyone: what KjeldBot can do, how it works, and a log in or "go to your dashboard" button |
| `/<your name>/` | your dashboard: add or remove the bot in your channel |
| `/<your name>/commands` | your channel's custom commands (read-only for everyone else) |
| `/<your name>/chat` | recent chat in your channel, and saying something as the bot |
| `/<your name>/profile` | your Twitch profile |
| `/admin` | bot admins only: bot account, start/stop, all channels |

Pages under `/<your name>/` are only visible to you, except the commands list: viewers
see that one read-only (the bot links to it with `!commands`).

## Styling

The look of the site comes from three files in `src/public/css/`:

| File | What is in it | Change it? |
| --- | --- | --- |
| `theme.css` | every color, font, size, spacing and corner radius, as variables; a dark version for dark mode | **yes: start here** |
| `base.css` | page layout, text, focus outlines, accessibility helpers | rarely |
| `components.css` | menu, cards, buttons, forms, tables, status labels, notices | when you want a building block to look different |

Change a variable in `theme.css` (for example `--color-primary`) and the whole site follows.
Your own extra rules can go at the bottom of `theme.css`. The pages are in
`src/views/pages/`, the shared header and footer in `src/views/layout.html`.

Useful classes: `card` (a block on a surface), `button` with `button--secondary`,
`button--danger` or `button--small`, `table`, `status` (colored by its `data-status`),
`muted` (grey small print), `visually-hidden` (only for screen readers).

## Bot setup

KjeldBot is one Twitch account that chats in every channel it has been added to. It runs
inside the dashboard server.

**Once, as admin:**

1. Log in to the dashboard and go to **Admin** (`/admin`). Click **Connect bot account**.
2. On Twitch, log in as the bot's account (use "Not you?" to switch from your own account).
   Twitch asks to allow reading and sending chat messages, and to chat as a chat bot.

The bot then starts by itself. Admins can stop and start it, and see every channel it is in.

> Connected the bot account before v0.5.0? Click **Connect bot account** once more: the
> Shared Chat setting needs the new "chat as a chat bot" permission (`user:bot`).

**Every streamer:**

1. Log in to the dashboard with your own Twitch account.
2. Click **Add the bot to my channel**. You can only add it to your own channel.
3. Recommended: type `/mod <botname>` in your chat, so the bot can always chat (and the
   Shared Chat setting below works).
4. Type `!ping` in your chat: the bot answers `Pong!`.

### Shared Chat

When streamers share their chat, Twitch normally shows the bot's replies in every channel
of the session. On your dashboard, **Only show the bot's replies in my own chat** (on by
default) keeps them in your chat only, and makes the bot ignore commands typed in your
partners' chats.

How: the bot then sends as a *chat bot* (with the app's own token), which Twitch lets
keep a message in one channel. Twitch only allows that when the bot account has the
`user:bot` permission and the bot is a moderator in your channel. If Twitch refuses, the
bot still answers the normal way (in every shared channel) and your dashboard shows a
warning; it tries again after 10 minutes. Messages sent as a chat bot get Twitch's
"Chat Bot" badge.

## Custom commands

Every channel has its own commands. Manage them on the **Commands** page
(`/<your name>/commands`), or in Twitch chat as the broadcaster or a moderator:

| In chat | Does |
| --- | --- |
| `!command add <name> <text>` | adds `!name` |
| `!command edit <name> <text>` | changes the text |
| `!command disable <name>` / `enable <name>` | turns it off / on |
| `!command remove <name>` | deletes it |
| `!regular add <name>` / `remove <name>` | adds or removes a regular (see below) |

In the text, `{user}` (who used it), `{channel}` and `{count}` (how often it was used)
are filled in. Names are letters, numbers and `_`; the `!` is not part of the name, and
the names of built-in commands (below) cannot be used.

### Built-in commands

These come with the bot. Their texts are fixed, and they cannot be added, renamed or
removed (not on the site, and not with `!command`). Like custom commands, each has its
own page (`/<your name>/commands/uptime`, or **Edit** on the Commands page) where you
can turn it on or off and change its settings:

| Command | Does | Default who | Default cooldown | Can change |
| --- | --- | --- | --- | --- |
| `!ping` | answers `Pong!` | everyone | 0 | on/off, cooldown, who, keywords |
| `!commands` | links to your commands page | everyone | 5 s | on/off, cooldown, who, keywords |
| `!uptime` | how long you have been live, or that you are offline | everyone | 5 s | on/off, cooldown, who, keywords |
| `!game` | the category you are streaming in | everyone | 5 s | on/off, cooldown, who, keywords |
| `!title` | your stream title | everyone | 5 s | on/off, cooldown, who, keywords |
| `!so <name>` | shoutout: "Go check out X at twitch.tv/x! They were last playing Y." | moderators | 5 s | on/off, cooldown, who |
| `!command ...` | manage custom commands from chat (see above) | moderators | 0 | on/off only |
| `!regular ...` | manage regulars from chat (see below) | moderators | 0 | on/off only |

`!so` has no keywords because it needs a name after it. `!command` and `!regular` are
always for you and your moderators only: otherwise viewers could change your commands.

`!uptime`, `!game`, `!title` and `!so` ask Twitch with the app's own token: no extra
permissions needed. If you turn a built-in off, an older custom command with the same
name (made before that built-in existed) is used instead.

**More settings per command:** click **Edit** on the Commands page, or go to
`/<your name>/commands/<name>` (without `!`, e.g. `/yourname/commands/discord`):

| Setting | What it does |
| --- | --- |
| Text | what the bot says |
| On | off: the bot ignores the command, but keeps it |
| Cooldown | seconds before it answers again in your chat (default 5, 0 = none, at most 3600) |
| Who can use it | everyone, or only some of: subscribers, regulars, VIPs, moderators. You (the streamer) can always use your own commands; no group ticked = only you |
| Keywords | words that also trigger it without `!`, as whole words: `discord` answers "what is your Discord?" too (at most 10) |

**Regulars** are viewers you mark yourself (Twitch has no such group). Add them at the
bottom of the Commands page, or let a moderator use `!regular add <name>` in chat. They
are saved by Twitch name: if a regular renames their account, add them again.

`!commands` posts a link to `/<channel>/commands`. There, everyone (no login needed) sees
a read-only list of the channel's commands that are on; only the channel owner, logged
in, gets the editor. The link uses `PUBLIC_URL` from `.env` (default
`http://localhost:3000`, which only works on your own computer: set it once the site is
online).

## Database

Everything is saved in one SQLite database: `data/kjeldbot.db` (ignored by git). Tables:
`channels` (where the bot is), `commands` (custom commands), `builtin_commands` (your
settings for the built-ins), `regulars`, `bot_account` (the bot's
Twitch tokens) and `sessions` (dashboard logins, so a restart does not log you out).

The bot's tokens are encrypted (AES-256-GCM) with `TOKEN_ENCRYPTION_KEY` from `.env`, so
the database file alone is not enough to use them. Keep that key: if it is lost or
changed, an admin must connect the bot account again (nothing else is lost).

The database is created and updated automatically when the server starts, by the
numbered steps in `src/db/migrations.js`. To change the database, add a new step at the
end of that list; never change a step that was already released.

Back up the database by copying `data/kjeldbot.db` while the server is stopped. Keep a
copy of `.env` too (somewhere safe): without `TOKEN_ENCRYPTION_KEY` the saved tokens
cannot be read.

## Running

```bash
npm start      # run the dashboard on http://localhost:3000
npm run dev    # same, but restarts on file changes and refreshes the browser
npm test       # run the automated tests
```

Stop the server with Ctrl+C: it leaves Twitch chat, finishes open requests and closes the
database properly.

## Tests

`npm test` runs every `test/*.test.js` file with Node's built-in test runner. Each file
runs on its own fresh in-memory database, with fake users and a fake Twitch, so tests
never touch `data/`, `.env` or the real Twitch. Run them before every commit.

The current version is shown at the bottom of the dashboard. It comes from `version` in `package.json`.

## API

The dashboard has a JSON API under `/api` (code in `src/api.js`). Errors are JSON too, for example `{"error":"Not logged in"}`.

| Endpoint | Login needed | Returns |
| --- | --- | --- |
| `GET /api/status` | no | dashboard version, uptime and bot state |
| `GET /api/me` | yes | the Twitch account you are logged in with |
| `GET /api/bot` | yes | bot status, and the bot in your own channel (admins: all channels) |
| `POST /api/bot/channel` | yes | adds the bot to your own channel |
| `PUT /api/bot/channel` | yes | settings for your channel: `{ "sharedChatOwnOnly": true }` or `false` |
| `DELETE /api/bot/channel` | yes | removes the bot from your own channel |
| `POST /api/bot/say` | yes | sends `{"message": "..."}` as the bot in your own channel |
| `GET /api/commands` | yes | the custom commands of your channel |
| `POST /api/commands` | yes | adds `{"name": "discord", "response": "..."}` |
| `GET /api/commands/<name>` | yes | one command, with all its settings |
| `PUT /api/commands/<name>` | yes | changes any of `response`, `enabled`, `cooldown` (seconds), `allowed` (e.g. `["everyone"]` or `["moderator","vip"]`), `keywords` (list) |
| `DELETE /api/commands/<name>` | yes | removes a command |
| `GET /api/builtins` | yes | the built-in commands, with your settings |
| `GET /api/builtins/<name>` | yes | one built-in, with your settings and which ones it has (`editable`) |
| `PUT /api/builtins/<name>` | yes | changes any of `enabled`, `cooldown`, `allowed`, `keywords` it has (the text cannot change) |
| `GET /api/regulars` | yes | the regulars of your channel |
| `POST /api/regulars` | yes | adds `{"login": "someviewer"}` |
| `DELETE /api/regulars/<name>` | yes | removes a regular |
| `POST /api/bot/start` | admin | turns the bot on |
| `POST /api/bot/stop` | admin | turns the bot off in every channel |

## License

MIT, see [LICENSE](LICENSE).
