// The database: one SQLite file, data/kjeldbot.db (ignored by git).
//
// Every part of the app uses the `db` exported here. The tables are created and
// changed by the migrations in ./migrations.js, which run when the server starts.

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const migrations = require('./migrations');

// DATABASE_PATH can point somewhere else, e.g. a test database. ':memory:' also works.
const dbPath = process.env.DATABASE_PATH || path.join(__dirname, '..', '..', 'data', 'kjeldbot.db');
if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });

const db = new Database(dbPath);

// WAL mode: reading and writing at the same time works better, and it is safer on a crash.
db.pragma('journal_mode = WAL');
// Make SQLite check that references between tables are valid.
db.pragma('foreign_keys = ON');

// Runs every migration that has not run yet. SQLite keeps a counter (user_version)
// inside the database file: migration 1 sets it to 1, migration 2 to 2, and so on.
function migrate() {
  const current = db.pragma('user_version', { simple: true });
  const dataDir = dbPath === ':memory:' ? null : path.dirname(dbPath);
  migrations.forEach((migration, index) => {
    const version = index + 1;
    if (version <= current) return;
    // A transaction: if a migration fails halfway, none of its changes are kept.
    db.transaction(() => {
      migration.up(db, { dataDir });
      db.pragma(`user_version = ${version}`);
    })();
    console.log(`Database: migrated to version ${version} (${migration.name})`);
  });
}

migrate();

module.exports = { db, dbPath };
