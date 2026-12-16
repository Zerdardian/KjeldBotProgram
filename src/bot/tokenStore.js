// Saves the bot account's Twitch tokens in data/bot-token.json, so the bot stays
// connected after a restart. The data/ folder is in .gitignore: these are secrets.

const fs = require('fs');
const path = require('path');

const tokenFile = path.join(__dirname, '..', '..', 'data', 'bot-token.json');

// Returns { accessToken, refreshToken, botId, botLogin } or null if no bot account is connected.
function loadToken() {
  if (!fs.existsSync(tokenFile)) return null;
  return JSON.parse(fs.readFileSync(tokenFile, 'utf8'));
}

function saveToken(token) {
  fs.mkdirSync(path.dirname(tokenFile), { recursive: true });
  fs.writeFileSync(tokenFile, JSON.stringify(token, null, 2), { mode: 0o600 });
}

function clearToken() {
  fs.rmSync(tokenFile, { force: true });
}

module.exports = { loadToken, saveToken, clearToken };
