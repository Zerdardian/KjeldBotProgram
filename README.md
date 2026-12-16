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

## Running

```bash
npm start      # run the dashboard on http://localhost:3000
npm run dev    # same, but restarts on file changes and refreshes the browser
```

The current version is shown at the bottom of the dashboard. It comes from `version` in `package.json`.

## License

MIT, see [LICENSE](LICENSE).
