# KjeldBotProgram

A Twitch chat bot built with Node.js, controlled through a web dashboard powered by Express.js.

> 🚧 Early stage: the project is being set up step by step.

## Planned features

- Connect to Twitch chat and respond to commands
- Web dashboard (Express.js) to control the bot: start/stop, send messages, manage commands
- Configuration through environment variables (`.env`)

## Requirements

- [Node.js](https://nodejs.org/) 20 or newer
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
5. Fill `SESSION_SECRET` with a random string:
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
6. Put your own Twitch name in `BOT_ADMINS`. Admins can log in and manage the bot itself.
7. Put the Twitch names of streamers who may use the bot in `DASHBOARD_ALLOWED_USERS`
   (separate names with commas). Only admins and these accounts can log in.

When logged in, your profile is at `http://localhost:3000/<your twitch name>/`.

Restart the server after changing `.env`.

## Bot setup

KjeldBot is one Twitch account that chats in every channel it has been added to. It runs
inside the dashboard server.

**Once, as admin:**

1. Log in to the dashboard. In the **Bot admin** panel, click **Connect bot account**.
2. On Twitch, log in as the bot's account (use "Not you?" to switch from your own account).
   Twitch asks to allow reading and sending chat messages.

The bot then starts by itself. Admins can stop and start it, and see every channel it is in.

**Every streamer:**

1. Log in to the dashboard with your own Twitch account.
2. Click **Add the bot to my channel**. You can only add it to your own channel.
3. Optional but recommended: type `/mod <botname>` in your chat, so the bot can always chat.
4. Type `!ping` in your chat: the bot answers `Pong!`.

Saved in `data/` (ignored by git): `bot-token.json` (the bot account's tokens) and
`channels.json` (the channels the bot is in). The bot rejoins them after a restart.

## Running

```bash
npm start      # run the dashboard on http://localhost:3000
npm run dev    # same, but restarts on file changes and refreshes the browser
```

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
| `POST /api/bot/start` | admin | turns the bot on |
| `POST /api/bot/stop` | admin | turns the bot off in every channel |

## License

MIT, see [LICENSE](LICENSE).
