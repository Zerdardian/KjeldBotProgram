// Timers: custom commands the bot also posts on its own (see `timer` in
// ./commandStore.js). A command with a timer is posted once both are true:
//   - at least `minutes` minutes went by since its last post, and
//   - at least `messages` chat messages came in since its last post,
// and, with liveOnly, the stream is live. So it never spams an empty or offline chat.
//
// Every TICK_MS the bot checks its channels, and posts at most one timer per channel
// per check: when several are due, the one that waited longest goes first.
//
// Counts and times are kept in memory: after a restart every timer waits its full
// time again (and the chat messages from then on count).

const store = require('./commandStore');

const TICK_MS = 30 * 1000;

// post(channel, command): sends the command's text in the channel.
// isLive(channelId): true when the stream is live.
// now(): the time in ms; can be changed in tests.
function createTimers({ post, isLive, now = Date.now }) {
  // channel id -> { messages: chat messages so far, last: Map(command name -> { at, messages }) }
  const channels = new Map();

  function channelState(channelId) {
    if (!channels.has(channelId)) channels.set(channelId, { messages: 0, last: new Map() });
    return channels.get(channelId);
  }

  // A chat message came in (not from the bot itself).
  function countMessage(channelId) {
    channelState(channelId).messages += 1;
  }

  // The timers of one channel that are due now, the longest waiting first.
  function dueTimers(channelId, time) {
    const state = channelState(channelId);
    const timers = store.listTimers(channelId);
    // Forget commands that were removed or whose timer was turned off.
    for (const name of state.last.keys()) {
      if (!timers.some((command) => command.name === name)) state.last.delete(name);
    }
    const due = [];
    for (const command of timers) {
      const last = state.last.get(command.name);
      if (!last) {
        // New timer (or the bot just started): its time starts now.
        state.last.set(command.name, { at: time, messages: state.messages });
      } else if (time - last.at >= command.timer.minutes * 60 * 1000
        && state.messages - last.messages >= command.timer.messages) {
        due.push({ command, last });
      }
    }
    return due.sort((a, b) => a.last.at - b.last.at);
  }

  // Checks every channel once. channels: [{ id, login, displayName }] the bot is in.
  async function tick(channelList) {
    const time = now();
    for (const channel of channelList) {
      const due = dueTimers(channel.id, time);
      if (due.length === 0) continue;

      let live = null; // Asked only when a live-only timer is due.
      for (const { command, last } of due) {
        if (command.timer.liveOnly) {
          if (live === null) {
            try {
              live = Boolean(await isLive(channel.id));
            } catch {
              live = false; // Could not ask Twitch: try again at the next check.
            }
          }
          if (!live) continue;
        }
        // Counted as posted also when sending fails: it tries again after its full time.
        last.at = time;
        last.messages = channelState(channel.id).messages;
        try {
          await post(channel, command);
        } catch (err) {
          console.error(`Bot: timer !${command.name} in #${channel.login} failed:`, err.message);
        }
        break; // At most one per channel per check.
      }
    }
  }

  // The bot left a channel: forget its counts.
  const forget = (channelId) => channels.delete(channelId);

  return { countMessage, tick, forget };
}

module.exports = { createTimers, TICK_MS };
