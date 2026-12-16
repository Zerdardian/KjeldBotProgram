// /<username>/chat: recent chat in your channel, and saying something as the bot.

async function refresh() {
  const bot = await fetchBot();
  if (!bot) return;

  $('bot-status').textContent = statusLabel(bot.status);
  const mine = bot.myChannel;
  $('chat-off').hidden = Boolean(mine);
  $('chat-on').hidden = !mine;
  if (!mine) return;

  $('channel-state').textContent = channelState(mine);
  $('bot-say').querySelector('button').disabled = !mine.joined;
  listItems(
    $('bot-messages'),
    mine.messages.slice().reverse().map((m) => `[${new Date(m.time).toLocaleTimeString()}] ${m.user}: ${m.text}`),
    'No messages yet.',
  );
}

$('bot-say').addEventListener('submit', async (event) => {
  event.preventDefault(); // Stay on the page instead of submitting the form normally.
  const input = event.target.elements.message;
  if (await send('POST', '/api/bot/say', { message: input.value })) input.value = '';
  refresh();
});

every(3000, refresh);
