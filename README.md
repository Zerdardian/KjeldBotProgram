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
6. Put your Twitch name in `DASHBOARD_ALLOWED_USERS` (more names: separate them with commas).
   Only these accounts can log in; if it is empty, nobody can.

When logged in, your profile is at `http://localhost:3000/<your twitch name>/`.

Restart the server after changing `.env`.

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

## License

MIT, see [LICENSE](LICENSE).
