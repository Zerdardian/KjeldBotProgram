// /<username>/chat: recent chat in a channel, and saying something as the bot.

// One chat line: the time, then "name: message".
function chatLine(message) {
  const fragment = document.createDocumentFragment();
  const time = document.createElement('time');
  time.dateTime = message.time;
  time.textContent = new Date(message.time).toLocaleTimeString();
  const name = document.createElement('strong');
  name.textContent = message.user;
  fragment.append(time, name);
  // Shared Chat: written in a partner's chat.
  if (message.from) {
    const from = document.createElement('span');
    from.className = 'muted';
    from.textContent = ` (in #${message.from})`;
    fragment.append(from);
  }
  fragment.append(`: ${message.text}`);
  return fragment;
}

async function refresh() {
  const bot = await fetchBot();
  if (!bot) return;

  setStatus($('bot-status'), bot.status);
  const mine = bot.myChannel;
  $('chat-off').hidden = Boolean(mine);
  $('chat-on').hidden = !mine;
  if (!mine) return;

  const { status, label } = channelState(mine);
  setStatus($('channel-state'), status, label);
  $('bot-say').querySelector('button').disabled = !mine.joined;
  listItems($('bot-messages'), mine.messages.slice().reverse().map(chatLine), 'No messages yet.');
}

$('bot-say').addEventListener('submit', async (event) => {
  event.preventDefault(); // Stay on the page instead of submitting the form normally.
  const input = event.target.elements.message;
  if (await send('POST', api('/api/bot/say'), { message: input.value })) input.value = '';
  refresh();
});

every(3000, refresh);
