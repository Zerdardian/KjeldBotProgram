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
7. Optional: put the Twitch names of streamers who may use the bot in
   `DASHBOARD_ALLOWED_USERS` (separate names with commas). You can also add them later
   on `/admin`, under **Allowed accounts**, without restarting. Only admins, these
   accounts, and the [moderators](#moderators) they pick can log in. Admins can only be
   set in `.env`.

Restart the server after changing `.env`.

## Pages

| Page | What is there |
| --- | --- |
| `/` | main page for everyone: what KjeldBot can do, how it works, and a log in or "go to your dashboard" button |
| `/<your name>/` | your dashboard: add or remove the bot in your channel |
| `/<your name>/commands` | your channel's custom commands (read-only for everyone else) |
| `/<your name>/chat` | recent chat in your channel, and saying something as the bot |
| `/<your name>/events` | what the bot says on follows, subs, raids and bits, and the Discord post when you go live |
| `/<your name>/moderators` | who may help manage your channel, and what each of them may do |
| `/<your name>/profile` | your Twitch profile |
| `/admin` | bot admins only: bot account, start/stop, all channels, who may log in |

**Header and footer:** logged in, the top right shows your Twitch profile picture and name
(a link to your profile) with **Log out**; the footer shows your account again, with Profile
and Log out. On a channel you help manage, the top right has **Exit** (back to your own
dashboard) instead, and the footer shows that streamer's picture and name, what you may do
there, and Log out. Logged out, both have a **Log in with Twitch** button. Profile pictures
are saved at login: someone who logged in before v0.6.0 shows their initials until they
log in again.

Pages under `/<your name>/` are only visible to you and your [moderators](#moderators)
(as far as you allowed them), except the commands list: viewers see that one read-only
(the bot links to it with `!commands`).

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

## Moderators

A streamer can let other people help manage their channel on the dashboard. On
**Moderators** (`/<your name>/moderators`), add their Twitch name and tick what they may do:

| Permission | What they can do in your channel |
| --- | --- |
| Commands (on by default) | add, change, turn on/off and remove commands, and their settings |
| Regulars | add and remove regulars |
| Chat | read your recent chat and send messages as the bot |
| Bot settings | the Shared Chat setting, and removing the bot from your channel |

Only the streamer can add the bot to their channel and manage the moderator list.
Changes count right away, also for a moderator who is logged in.

- Moderators can log in even when they are not in `DASHBOARD_ALLOWED_USERS`. Then they
  have no channel of their own: their dashboard only lists the channels they help manage.
  Someone in `DASHBOARD_ALLOWED_USERS` sees those channels below their own dashboard.
- On a channel they help manage, a bar at the top shows whose channel it is, with links
  to the pages they may open (`/<streamer>/`, `/<streamer>/commands`, `/<streamer>/chat`).
- Dashboard moderators are separate from Twitch moderators: being a mod in Twitch chat
  gives no dashboard access (Twitch mods can still use `!command` and `!regular` in chat).
- A moderator is added by name. The first time they log in, their Twitch account id is
  saved: from then on they keep access after a rename, and someone who later takes their
  old name does not get it.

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

Names are letters, numbers and `_`; the `!` is not part of the name, and the names of
built-in commands (below) cannot be used.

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
| `!followage [name]` | how long you (or name) follow the channel | everyone | 5 s | on/off, cooldown, who, keywords |
| `!so <name>` | shoutout: "Go check out X at twitch.tv/x! They were last playing Y." | moderators | 5 s | on/off, cooldown, who |
| `!command ...` | manage custom commands from chat (see above) | moderators | 0 | on/off only |
| `!regular ...` | manage regulars from chat (see below) | moderators | 0 | on/off only |

`!so` has no keywords because it needs a name after it. `!command` and `!regular` are
always for you and your Twitch moderators only: otherwise viewers could change your
commands. Dashboard moderators with the Commands permission can change the built-ins'
settings too.

`!uptime`, `!game`, `!title`, `!followage` and `!so` ask Twitch with the bot account's
token. `!followage` also needs the bot to be a moderator in your channel. If you turn a
built-in off, an older custom command with the same name (made before that built-in
existed) is used instead.

**Variables** in the text are filled in when the command is used:

| Variable | Becomes |
| --- | --- |
| `{user}` | whoever used the command |
| `{touser}` | the name after the command (`!hug @Kjeld` gives `Kjeld`), or else whoever used it |
| `{channel}` | the streamer's name |
| `{count}` | how often the command was used |
| `{random}` | a number from 1 to 100; `{random:1-6}` from 1 to 6; `{random:heads\|tails}` one of the choices |
| `{uptime}` | how long the stream has been live (`2 hours 5 minutes`), or `offline` |
| `{game}` | the game (category) set on Twitch |
| `{title}` | the stream title |
| `{followage}` | how long whoever used it follows the channel (`1 year 2 months`), or `not following` |

`{uptime}`, `{game}`, `{title}` and `{followage}` ask Twitch (answers are kept for 30
seconds). If Twitch does not answer, they become `unknown`. Unknown `{words}` stay as
they are.

`!followage` and `{followage}` need the bot to be a **moderator** in the channel (Twitch
only shows followers to moderators), and the bot account must have been connected with
v0.6.0 or later.

> Connected the bot account before v0.6.0? Click **Connect bot account** on `/admin`
> once more: `!followage` needs the new "read followers" permission
> (`moderator:read:followers`).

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

## Twitch events

On **Events** (`/<your name>/events`) you choose what the bot says in chat when something
happens in your channel, per event:

| Event | On by default | Variables (besides `{channel}` and `{random}`) |
| --- | --- | --- |
| Follow | no (follow bots can flood a chat) | `{user}` |
| New sub | yes | `{user}`, `{tier}` (Tier 1/2/3 or Prime) |
| Resub | yes | `{user}`, `{months}`, `{streak}`, `{tier}`, `{message}` (what they wrote) |
| Gifted sub | yes | `{user}`, `{recipient}`, `{tier}`, `{total}` (gifts by them so far) |
| Gifted subs to the community | yes | `{user}`, `{count}`, `{tier}`, `{total}` |
| Raid | yes | `{user}`, `{viewers}`; optionally only from a number of viewers |
| Bits | yes | `{user}`, `{bits}`, `{message}`; optionally only from a number of bits |
| Stream started (Discord) | no | `{title}`, `{game}`, `{link}` |

- A community gift gets one message, not one per gifted sub. Anonymous gifts say
  "An anonymous gifter".
- During Shared Chat, events in the partner channels are ignored.
- At most one follow message per 5 seconds, so a follow bot attack does not make the bot spam.
- **Stream started** posts to a Discord channel through a webhook (in Discord: Server
  Settings, Integrations, Webhooks, New Webhook, Copy Webhook URL). The address is stored
  encrypted and never shown again. `@everyone` in the text pings everyone. Twitch may say
  "online" twice: the bot posts once per 10 minutes at most.
- **Send test** runs a made-up event through the same steps as a real one.
- Follows need the bot to be a **moderator** in your channel, and a bot account connected
  with the "read followers" permission (see `!followage`). Without it, the dashboard shows a
  warning; all other events still work.

The events use the bot account's own token (`channel.chat.notification`, `channel.follow`,
`stream.online`, and the `cheer` of chat messages): streamers do not have to give extra
permissions. Every event goes through `src/bot/channelEvents.js`, which also emits it
(`emitter.on('event', ...)`), so on-stream alerts can be built on top later (see IDEAS.md).

## Database

Everything is saved in one SQLite database: `data/kjeldbot.db` (ignored by git). Tables:
`channels` (where the bot is), `commands` (custom commands), `builtin_commands` (your
settings for the built-ins), `regulars`, `moderators` (dashboard moderators and their
permissions), `allowed_users` (accounts allowed on `/admin`), `bot_account` (the bot's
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
| `GET /api/me` | yes | the Twitch account you are logged in with, and the channels you moderate |
| `GET /api/bot` | yes | bot status, and the bot in the channel (admins: all channels) |
| `POST /api/bot/channel` | streamer | adds the bot to your own channel |
| `PUT /api/bot/channel` | Bot settings | settings for the channel: `{ "sharedChatOwnOnly": true }` or `false` |
| `DELETE /api/bot/channel` | Bot settings | removes the bot from the channel |
| `POST /api/bot/say` | Chat | sends `{"message": "..."}` as the bot in the channel |
| `GET /api/commands` | Commands | the custom commands of the channel |
| `POST /api/commands` | Commands | adds `{"name": "discord", "response": "..."}` |
| `GET /api/commands/<name>` | Commands | one command, with all its settings |
| `PUT /api/commands/<name>` | Commands | changes any of `response`, `enabled`, `cooldown` (seconds), `allowed` (e.g. `["everyone"]` or `["moderator","vip"]`), `keywords` (list) |
| `DELETE /api/commands/<name>` | Commands | removes a command |
| `GET /api/builtins` | Commands | the built-in commands, with the channel's settings |
| `GET /api/builtins/<name>` | Commands | one built-in, with its settings and which ones it has (`editable`) |
| `PUT /api/builtins/<name>` | Commands | changes any of `enabled`, `cooldown`, `allowed`, `keywords` it has (the text cannot change) |
| `GET /api/regulars` | Regulars | the regulars of the channel |
| `POST /api/regulars` | Regulars | adds `{"login": "someviewer"}` |
| `DELETE /api/regulars/<name>` | Regulars | removes a regular |
| `GET /api/events` | Bot settings | the event settings of the channel, and its recent events |
| `PUT /api/events/<type>` | Bot settings | changes any of `enabled`, `message`, `minAmount`, `discordWebhook` (`online` only; `""` removes it) |
| `POST /api/events/<type>/test` | Bot settings | answers a made-up event: `{"said": ...}`, `{"posted": ...}` or `{"skipped": reason}` |
| `GET /api/moderators` | streamer | your dashboard moderators, and the possible permissions |
| `POST /api/moderators` | streamer | adds `{"login": "somemod", "permissions": ["commands"]}` |
| `PUT /api/moderators/<name>` | streamer | changes `{"permissions": [...]}` |
| `DELETE /api/moderators/<name>` | streamer | removes a moderator |
| `POST /api/bot/start` | admin | turns the bot on |
| `POST /api/bot/stop` | admin | turns the bot off in every channel |
| `GET /api/admin/allowed` | admin | everyone who may log in, with `source`: `admin` / `env` (from `.env`) or `site` |
| `POST /api/admin/allowed` | admin | allows `{"login": "somestreamer"}` to log in and add the bot |
| `DELETE /api/admin/allowed/<name>` | admin | takes an account added on `/admin` off the list (`.env` ones: change `.env`) |

**Which channel:** endpoints work on your own channel. Add `?channel=<name>` to use a
channel you help manage as a moderator (for example `GET /api/commands?channel=kjeld`).
"Streamer" means your own channel only; Commands, Regulars, Chat and Bot settings are
the [moderator permissions](#moderators) (the streamer has all of them).

## License

MIT, see [LICENSE](LICENSE).
