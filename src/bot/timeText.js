// Times in the streamer's own time zone, for {time}, {date} and {countdown:...}.
// A time zone is a name like "Europe/Amsterdam" (set on the dashboard); '' means the
// time zone of the computer the server runs on.

const serverTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

// True for a time zone name that this computer knows, like "Europe/Amsterdam".
function isTimeZone(name) {
  if (typeof name !== 'string' || !name) return false;
  try {
    Intl.DateTimeFormat('en-GB', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

const zoneOrServer = (timeZone) => (isTimeZone(timeZone) ? timeZone : serverTimeZone());

// "20:15"
const formatClock = (date, timeZone) => date.toLocaleTimeString('en-GB', {
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: zoneOrServer(timeZone),
});

// "17 December 2026"
const formatDay = (date, timeZone) => date.toLocaleDateString('en-GB', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: zoneOrServer(timeZone),
});

// How many ms the time zone is ahead of UTC at moment `ms`.
function zoneOffset(ms, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(ms));
  const get = (type) => Number(parts.find((part) => part.type === type).value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUtc - Math.floor(ms / 1000) * 1000;
}

// "2026-12-31 20:00" or "2026-12-31" (midnight), as a time in that time zone.
// Returns a Date, or null when the text is not such a date.
function parseLocal(text, timeZone) {
  const match = String(text || '').trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?$/);
  if (!match) return null;
  const [year, month, day, hour = 0, minute = 0] = match.slice(1).map((n) => (n === undefined ? undefined : Number(n)));
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  const zone = zoneOrServer(timeZone);
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  // The offset can differ around a clock change, so check once more.
  let ms = wall - zoneOffset(wall, zone);
  const again = wall - zoneOffset(ms, zone);
  if (again !== ms) ms = again;
  return new Date(ms);
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// How long until `target`: "3 days 4 hours", "2 hours 5 minutes", "less than a minute".
// null when it has passed.
function formatCountdown(target, now = new Date()) {
  const minutes = Math.floor((target - now) / 60000);
  if (target - now <= 0) return null;
  if (minutes < 1) return 'less than a minute';
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const parts = [];
  if (days) parts.push(plural(days, 'day'));
  if (hours) parts.push(plural(hours, 'hour'));
  if (minutes % 60) parts.push(plural(minutes % 60, 'minute'));
  return parts.slice(0, 2).join(' ');
}

module.exports = { isTimeZone, serverTimeZone, formatClock, formatDay, parseLocal, formatCountdown };
