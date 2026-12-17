// Automatic database backups: a copy of data/kjeldbot.db in data/backups/, made while the
// dashboard runs (SQLite's online backup: the bot keeps working meanwhile).
//
//   BACKUP_EVERY_HOURS  how often (default 24; 0 = no automatic backups)
//   BACKUP_KEEP         how many backups to keep; older ones are deleted (default 14)
//   BACKUP_DIR          where (default: a "backups" folder next to the database)
//
// Every hour the dashboard checks how old the newest backup is, so a restart does not
// reset the schedule (and a dashboard that was off for days makes one right away).
// Admins see the backups on /admin and can make one by hand.
//
// A backup holds everything in the database, also the bot account's tokens (encrypted:
// TOKEN_ENCRYPTION_KEY from .env is needed to use them) and login sessions. Keep the
// folder private, like data/.
//
// Restoring: stop the dashboard, copy a backup over data/kjeldbot.db, and remove
// data/kjeldbot.db-wal and data/kjeldbot.db-shm if they exist. Then start it again.

const fs = require('fs');
const path = require('path');
const { db, dbPath } = require('./db');

const CHECK_EVERY_MS = 60 * 60 * 1000; // Look once an hour whether a backup is due.
const FIRST_CHECK_MS = 30 * 1000; // The first look: shortly after starting.
const NAME_PATTERN = /^kjeldbot-\d{4}-\d{2}-\d{2}-\d{6}\.db$/;

let timer = null;
let running = null; // The backup being made right now (a promise), or null.
let lastError = null; // { time, message } of the last failed backup, for /admin.

// A whole number from .env, or `fallback` when it is missing or not a whole number >= min.
function envNumber(name, fallback, min) {
  const value = Number(process.env[name]);
  return process.env[name] !== undefined && process.env[name] !== '' && Number.isInteger(value) && value >= min ? value : fallback;
}

function settings() {
  return {
    everyHours: envNumber('BACKUP_EVERY_HOURS', 24, 0),
    keep: envNumber('BACKUP_KEEP', 14, 1),
    dir: process.env.BACKUP_DIR || path.join(path.dirname(dbPath), 'backups'),
  };
}

const canBackUp = () => dbPath !== ':memory:';

// "kjeldbot-2026-12-17-094512.db" (UTC), so the names sort by time.
function fileName(date = new Date()) {
  const stamp = date.toISOString().replace(/[-:T]/g, '').slice(0, 14); // 20261217094512
  return `kjeldbot-${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}-${stamp.slice(8)}.db`;
}

// The backups in the folder, newest first: [{ name, size, createdAt }].
function listBackups() {
  const { dir } = settings();
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((name) => NAME_PATTERN.test(name))
    .map((name) => {
      const stat = fs.statSync(path.join(dir, name));
      return { name, size: stat.size, createdAt: stat.mtime.toISOString() };
    })
    .sort((a, b) => b.name.localeCompare(a.name));
}

// Deletes the oldest backups, so `keep` are left.
function prune() {
  const { dir, keep } = settings();
  for (const old of listBackups().slice(keep)) {
    fs.rmSync(path.join(dir, old.name), { force: true });
    console.log(`Backups: deleted old backup ${old.name}`);
  }
}

// Makes a backup now. Returns { name, size, createdAt }. While one is being made, a
// second call gets that same one.
function backupNow() {
  if (!canBackUp()) {
    const err = new Error('The database is in memory only: there is nothing to back up.');
    err.status = 400;
    err.expose = true;
    return Promise.reject(err);
  }
  if (running) return running;
  running = (async () => {
    const { dir } = settings();
    fs.mkdirSync(dir, { recursive: true });
    let name = fileName();
    // Two in the same second (by hand, right after an automatic one): wait a moment.
    if (fs.existsSync(path.join(dir, name))) {
      await new Promise((resolve) => { setTimeout(resolve, 1000); });
      name = fileName();
    }
    const file = path.join(dir, name);
    const partial = `${file}.part`; // Not listed until it is complete.
    try {
      await db.backup(partial);
      fs.renameSync(partial, file);
    } catch (err) {
      fs.rmSync(partial, { force: true });
      lastError = { time: new Date().toISOString(), message: err.message };
      console.error('Backups: backup failed:', err.message);
      throw err;
    }
    lastError = null;
    console.log(`Backups: saved ${name}`);
    prune();
    return listBackups().find((backup) => backup.name === name);
  })().finally(() => { running = null; });
  return running;
}

// Makes a backup if the newest one is older than everyHours (or there is none).
async function backupIfDue(now = Date.now()) {
  const { everyHours } = settings();
  if (!canBackUp() || everyHours === 0) return null;
  const newest = listBackups()[0];
  if (newest && now - new Date(newest.createdAt).getTime() < everyHours * 3600 * 1000) return null;
  return backupNow().catch(() => null); // Already logged and shown on /admin.
}

// Starts the automatic backups (from src/index.js).
function startBackups() {
  const { everyHours, dir } = settings();
  if (!canBackUp() || everyHours === 0) {
    console.log('Backups: automatic backups are off.');
    return;
  }
  console.log(`Backups: every ${everyHours} hours in ${dir}, keeping ${settings().keep}.`);
  const check = () => { backupIfDue(); };
  timer = setTimeout(function loop() {
    check();
    timer = setTimeout(loop, CHECK_EVERY_MS);
    timer.unref(); // This timer alone does not keep Node running.
  }, FIRST_CHECK_MS);
  timer.unref();
}

// Stops the automatic backups and waits for one that is being made (before the
// database closes, on shutdown).
async function stopBackups() {
  clearTimeout(timer);
  timer = null;
  if (running) await running.catch(() => {});
}

// For /admin.
function backupStatus() {
  const { everyHours, keep, dir } = settings();
  return {
    available: canBackUp(),
    everyHours,
    keep,
    dir: path.relative(process.cwd(), dir) || dir,
    running: Boolean(running),
    lastError,
    backups: canBackUp() ? listBackups() : [],
  };
}

module.exports = {
  startBackups, stopBackups, backupNow, backupIfDue, backupStatus, listBackups, fileName,
};
