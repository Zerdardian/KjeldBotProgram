// Database backups (src/backups.js), on a real database file in a temporary folder.
const { startApp } = require('./helpers');
const fs = require('fs');
const os = require('os');
const path = require('path');

// After helpers.js (which picks an in-memory database), before any app code loads.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kjeldbot-backups-'));
process.env.DATABASE_PATH = path.join(dir, 'kjeldbot.db');
process.env.BACKUP_KEEP = '3';
delete process.env.BACKUP_DIR;
delete process.env.BACKUP_EVERY_HOURS;

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { db } = require('../src/db');
const backups = require('../src/backups');
const { apiRouter } = require('../src/api');

const backupDir = path.join(dir, 'backups');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('file names sort by time', () => {
  assert.equal(backups.fileName(new Date('2026-12-17T09:45:12Z')), 'kjeldbot-2026-12-17-094512.db');
});

test('a backup is a complete copy of the database', async () => {
  db.prepare("INSERT INTO commands (channel_id, name, response, created_by) VALUES ('1', 'hello', 'Hi there', 'x')").run();
  const backup = await backups.backupNow();
  assert.match(backup.name, /^kjeldbot-\d{4}-\d{2}-\d{2}-\d{6}\.db$/);
  const copy = new Database(path.join(backupDir, backup.name), { readonly: true });
  assert.equal(copy.prepare("SELECT response FROM commands WHERE name = 'hello'").get().response, 'Hi there');
  assert.equal(copy.pragma('user_version', { simple: true }), db.pragma('user_version', { simple: true }));
  copy.close();
  assert.equal(fs.readdirSync(backupDir).some((name) => name.endsWith('.part')), false);
});

test('only the newest BACKUP_KEEP are kept; other files are left alone', async () => {
  fs.writeFileSync(path.join(backupDir, 'notes.txt'), 'mine');
  for (const day of ['01', '02', '03', '04']) {
    fs.copyFileSync(path.join(backupDir, backups.listBackups()[0].name), path.join(backupDir, `kjeldbot-2020-01-${day}-000000.db`));
  }
  await backups.backupNow();
  const names = backups.listBackups().map((b) => b.name);
  assert.equal(names.length, 3);
  assert.equal(names.includes('kjeldbot-2020-01-01-000000.db'), false, 'the oldest went');
  assert.ok(fs.existsSync(path.join(backupDir, 'notes.txt')));
});

test('automatic: only when the newest backup is older than BACKUP_EVERY_HOURS', async () => {
  const before = backups.listBackups()[0].name;
  assert.equal(await backups.backupIfDue(), null, 'a fresh backup exists');
  const newest = path.join(backupDir, before);
  const twoDaysAgo = new Date(Date.now() - 48 * 3600 * 1000);
  for (const b of backups.listBackups()) fs.utimesSync(path.join(backupDir, b.name), twoDaysAgo, twoDaysAgo);
  await new Promise((resolve) => { setTimeout(resolve, 1100); }); // A new name: the next second.
  const made = await backups.backupIfDue();
  assert.ok(made && made.name !== before);
  assert.ok(fs.existsSync(newest) || backups.listBackups().length === 3);

  process.env.BACKUP_EVERY_HOURS = '0';
  for (const b of backups.listBackups()) fs.utimesSync(path.join(backupDir, b.name), twoDaysAgo, twoDaysAgo);
  assert.equal(await backups.backupIfDue(), null, 'off');
  delete process.env.BACKUP_EVERY_HOURS;
});

test('API: admins only', async () => {
  const app = await startApp((a) => a.use('/api', apiRouter));
  try {
    assert.equal((await app.request('/api/admin/backups', { as: 'normal' })).status, 403);
    assert.equal((await app.request('/api/admin/backups', { as: 'normal', method: 'POST' })).status, 403);
    const status = await (await app.request('/api/admin/backups', { as: 'admin' })).json();
    assert.deepEqual([status.available, status.everyHours, status.keep], [true, 24, 3]);
    assert.equal(status.backups.length, 3);
    await new Promise((resolve) => { setTimeout(resolve, 1100); });
    const res = await app.request('/api/admin/backups', { as: 'admin', method: 'POST' });
    assert.equal(res.status, 201);
    const result = await res.json();
    assert.equal(result.backups[0].name, result.backup.name);
  } finally {
    await app.close();
  }
});
