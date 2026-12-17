// Quotes (table quotes): funny or memorable things said on stream, numbered per channel.
//
// In chat (built-in !quote, see ./chatCommands.js):
//   !quote               a random quote
//   !quote 12            quote #12
//   !quote castle        a random quote with "castle" in it
//   !quote add <text>    moderators: add one (the current game is saved with it)
//   !quote edit 12 <text>, !quote remove 12   moderators
// In any command text: {quote} gives a random quote.
// Managed on /<username>/quotes; viewers see a read-only list there.
//
// A quote: { number, text, game, addedBy, addedAt }. A new quote gets the highest
// number + 1, so numbers stay the same when another quote is removed.

const { db } = require('../db');
const { CommandError } = require('./commandRules');

const MAX_TEXT_LENGTH = 400;
const MAX_GAME_LENGTH = 100;

const toQuote = (row) => row && {
  number: row.number,
  text: row.text,
  game: row.game,
  addedBy: row.added_by,
  addedAt: row.added_at,
};

function checkText(text) {
  // Quote marks around the whole text are added when it is shown.
  const clean = String(text ?? '').trim().replace(/^"(.*)"$/s, '$1').trim();
  if (!clean) throw new CommandError('The quote needs a text.');
  if (clean.length > MAX_TEXT_LENGTH) throw new CommandError(`The quote is too long (at most ${MAX_TEXT_LENGTH} characters).`);
  return clean;
}

const checkGame = (game) => String(game ?? '').trim().slice(0, MAX_GAME_LENGTH);

function checkNumber(number) {
  const n = Number(String(number).replace(/^#/, ''));
  if (!Number.isInteger(n) || n < 1) throw new CommandError(`"${String(number).slice(0, 20)}" is not a quote number.`);
  return n;
}

function listQuotes(channelId) {
  return db.prepare('SELECT * FROM quotes WHERE channel_id = ? ORDER BY number').all(channelId).map(toQuote);
}

function getQuote(channelId, number) {
  return toQuote(db.prepare('SELECT * FROM quotes WHERE channel_id = ? AND number = ?').get(channelId, checkNumber(number))) || null;
}

// A random quote, or with `search`: a random one that contains it (case ignored). null if none.
function randomQuote(channelId, search = '') {
  const quotes = listQuotes(channelId)
    .filter((quote) => !search || quote.text.toLowerCase().includes(search.toLowerCase()));
  return quotes.length ? quotes[Math.floor(Math.random() * quotes.length)] : null;
}

function addQuote(channelId, text, addedBy, game = '') {
  text = checkText(text);
  const add = db.transaction(() => {
    const number = db.prepare('SELECT COALESCE(MAX(number), 0) + 1 AS n FROM quotes WHERE channel_id = ?').get(channelId).n;
    db.prepare('INSERT INTO quotes (channel_id, number, text, game, added_by) VALUES (?, ?, ?, ?, ?)')
      .run(channelId, number, text, checkGame(game), addedBy);
    return number;
  });
  return getQuote(channelId, add());
}

// changes: any of { text, game }.
function updateQuote(channelId, number, changes) {
  number = checkNumber(number);
  const columns = {};
  if (changes.text !== undefined) columns.text = checkText(changes.text);
  if (changes.game !== undefined) columns.game = checkGame(changes.game);
  if (Object.keys(columns).length === 0) throw new CommandError('Nothing to change: send text and/or game.');
  const sets = Object.keys(columns).map((column) => `${column} = @${column}`).join(', ');
  const result = db.prepare(`UPDATE quotes SET ${sets} WHERE channel_id = @channelId AND number = @number`)
    .run({ ...columns, channelId, number });
  if (result.changes === 0) throw new CommandError(`There is no quote #${number}.`, 404);
  return getQuote(channelId, number);
}

function removeQuote(channelId, number) {
  number = checkNumber(number);
  const result = db.prepare('DELETE FROM quotes WHERE channel_id = ? AND number = ?').run(channelId, number);
  if (result.changes === 0) throw new CommandError(`There is no quote #${number}.`, 404);
  return number;
}

// '#12: "text" [Minecraft, 3 March 2026]', as the bot says it.
function formatQuote(quote) {
  const date = new Date(`${quote.addedAt.replace(' ', 'T')}Z`)
    .toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const extra = [quote.game, date].filter(Boolean).join(', ');
  return `#${quote.number}: "${quote.text}" [${extra}]`;
}

module.exports = {
  listQuotes, getQuote, randomQuote, addQuote, updateQuote, removeQuote, formatQuote, checkNumber,
};
