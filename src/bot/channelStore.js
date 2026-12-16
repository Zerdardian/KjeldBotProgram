// The channels the bot has been added to, saved in data/channels.json so the bot
// rejoins them after a restart. Each channel: { id, login, displayName, addedAt }.

const fs = require('fs');
const path = require('path');

const channelsFile = path.join(__dirname, '..', '..', 'data', 'channels.json');

function loadChannels() {
  if (!fs.existsSync(channelsFile)) return [];
  return JSON.parse(fs.readFileSync(channelsFile, 'utf8'));
}

function saveChannels(channels) {
  fs.mkdirSync(path.dirname(channelsFile), { recursive: true });
  fs.writeFileSync(channelsFile, JSON.stringify(channels, null, 2));
}

// Adds a channel (or updates its name if it was already added).
function addChannel(channel) {
  const channels = loadChannels().filter((c) => c.id !== channel.id);
  channels.push({ ...channel, addedAt: new Date().toISOString() });
  saveChannels(channels);
}

function removeChannel(channelId) {
  saveChannels(loadChannels().filter((c) => c.id !== channelId));
}

module.exports = { loadChannels, addChannel, removeChannel };
