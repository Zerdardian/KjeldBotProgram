// The rules for command settings, shared by custom commands (./commandStore.js) and
// built-in commands (./builtinCommands.js), so both are checked the same way.

const MAX_COOLDOWN = 3600; // One hour.
const MAX_KEYWORDS = 10;
const MAX_KEYWORD_LENGTH = 50;
// The groups a command can be limited to (besides 'everyone').
const GROUPS = ['subscriber', 'regular', 'vip', 'moderator'];

// A mistake by the user (bad name, command does not exist, ...). The message can be
// shown as-is: the API answers with `status` (400, or 404 when the command does not
// exist), the chat bot replies with the message.
class CommandError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
    this.expose = true;
  }
}

// Seconds before a command answers again in the same channel. 0 = no cooldown.
function checkCooldown(cooldown) {
  const seconds = Number(cooldown);
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > MAX_COOLDOWN) {
    throw new CommandError(`The cooldown must be a whole number of seconds, from 0 to ${MAX_COOLDOWN}.`);
  }
  return seconds;
}

// Who may use it. ['vip', 'moderator', 'vip'] -> ['vip', 'moderator']; 'everyone' wins
// over the rest; [] = only the streamer.
function checkAllowed(allowed) {
  if (!Array.isArray(allowed)) throw new CommandError('"allowed" must be a list, like ["everyone"] or ["moderator"].');
  if (allowed.includes('everyone')) return ['everyone'];
  const unknown = allowed.find((group) => !GROUPS.includes(group));
  if (unknown !== undefined) {
    throw new CommandError(`Unknown group "${unknown}". Use everyone, ${GROUPS.join(', ')}.`);
  }
  return GROUPS.filter((group) => allowed.includes(group)); // Fixed order, no doubles.
}

// Words that also trigger a command without "!". Cleans them up: lowercase, no
// doubles, no empty ones.
function checkKeywords(keywords) {
  if (!Array.isArray(keywords)) throw new CommandError('"keywords" must be a list of words.');
  const clean = [...new Set(keywords.map((k) => String(k).trim().toLowerCase().replace(/\s+/g, ' ')).filter(Boolean))];
  if (clean.length > MAX_KEYWORDS) throw new CommandError(`At most ${MAX_KEYWORDS} keywords per command.`);
  for (const keyword of clean) {
    if (keyword.length > MAX_KEYWORD_LENGTH) {
      throw new CommandError(`The keyword "${keyword.slice(0, 20)}..." is too long (at most ${MAX_KEYWORD_LENGTH} characters).`);
    }
    if (keyword.startsWith('!')) throw new CommandError(`Keywords work without "!": use "${keyword.slice(1)}".`);
    if (!/[\p{L}\p{N}]/u.test(keyword)) throw new CommandError(`The keyword "${keyword}" needs a letter or number.`);
  }
  return clean;
}

// True if `keyword` is in `text` as a whole word (or words): "discord" is found in
// "what's your Discord?", but not in "discordant".
function containsKeyword(text, keyword) {
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'iu').test(text);
}

module.exports = {
  CommandError, GROUPS, checkCooldown, checkAllowed, checkKeywords, containsKeyword,
};
