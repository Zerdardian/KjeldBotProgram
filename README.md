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
| `/` | Logged out: log in. Logged in: add or remove the bot in your channel |
| `/<your name>/commands` | your channel's custom commands (read-only for everyone else) |
| `/<your name>/chat` | recent chat in your channel, and saying something as the bot |
| `/<your name>/` | your Twitch profile |
| `/admin` | bot admins only: bot account, start/stop, all channels |

Pages under `/<your name>/` are only visible to you, except the commands list: viewers
see that one read-only (the bot links to it with `!commands`).

## Bot setup

KjeldBot is one Twitch account that chats in every channel it has been added to. It runs
inside the dashboard server.

**Once, as admin:**

1. Log in to the dashboard and go to **Admin** (`/admin`). Click **Connect bot account**.
2. On Twitch, log in as the bot's account (use "Not you?" to switch from your own account).
   Twitch asks to allow reading and sending chat messages.

The bot then starts by itself. Admins can stop and start it, and see every channel it is in.

**Every streamer:**

1. Log in to the dashboard with your own Twitch account.
2. Click **Add the bot to my channel**. You can only add it to your own channel.
3. Optional but recommended: type `/mod <botname>` in your chat, so the bot can always chat.
4. Type `!ping` in your chat: the bot answers `Pong!`.

## Custom commands

Every channel has its own commands. Manage them on the **Commands** page
(`/<your name>/commands`), or in Twitch chat as the broadcaster or a moderator:

| In chat | Does |
| --- | --- |
| `!command add <name> <text>` | adds `!name` |
| `!command edit <name> <text>` | changes the text |
| `!command disable <name>` / `enable <name>` | turns it off / on |
| `!command remove <name>` | deletes it |

Anyone can then use `!name`. In the text, `{user}` (who used it), `{channel}` and
`{count}` (how often it was used) are filled in. Each command answers at most once per
5 seconds. Built-in, and not available as names: `!ping`, `!command`, `!commands`.

`!commands` posts a link to `/<channel>/commands`. There, everyone (no login needed) sees
a read-only list of the channel's commands that are on; only the channel owner, logged
in, gets the editor. The link uses `PUBLIC_URL` from `.env` (default
`http://localhost:3000`, which only works on your own computer: set it once the site is
online).

## Database

Everything is saved in one SQLite database: `data/kjeldbot.db` (ignored by git). Tables:
`channels` (where the bot is), `commands` (custom commands), `bot_account` (the bot's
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
| `DELETE /api/bot/channel` | yes | removes the bot from your own channel |
| `POST /api/bot/say` | yes | sends `{"message": "..."}` as the bot in your own channel |
| `GET /api/commands` | yes | the custom commands of your channel |
| `POST /api/commands` | yes | adds `{"name": "discord", "response": "..."}` |
| `PUT /api/commands/<name>` | yes | changes `{"response": "..."}` and/or `{"enabled": false}` |
| `DELETE /api/commands/<name>` | yes | removes a command |
| `POST /api/bot/start` | admin | turns the bot on |
| `POST /api/bot/stop` | admin | turns the bot off in every channel |

## License

MIT, see [LICENSE](LICENSE).
