// Keeps dashboard login sessions in the database (table sessions) instead of in memory,
// so you stay logged in when the server restarts.
//
// express-session works with any "store" that has these methods: get, set, destroy
// and touch. Each one gets a callback, which it calls with (error, result).

const session = require('express-session');
const { db } = require('./index');

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

class SqliteSessionStore extends session.Store {
  constructor() {
    super();
    this.getStatement = db.prepare('SELECT data FROM sessions WHERE sid = ? AND expires_at > ?');
    this.setStatement = db.prepare(`
      INSERT INTO sessions (sid, data, expires_at) VALUES (?, ?, ?)
      ON CONFLICT (sid) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at
    `);
    this.touchStatement = db.prepare('UPDATE sessions SET expires_at = ? WHERE sid = ?');
    this.destroyStatement = db.prepare('DELETE FROM sessions WHERE sid = ?');
    this.cleanupStatement = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');

    // Remove expired sessions now and then. unref(): this timer alone does not keep Node running.
    this.cleanup();
    setInterval(() => this.cleanup(), 60 * 60 * 1000).unref();
  }

  // When a session ends: the cookie's expiry date, or one day from now if it has none.
  static expiresAt(sessionData) {
    const expires = sessionData.cookie && sessionData.cookie.expires;
    return expires ? new Date(expires).getTime() : Date.now() + ONE_DAY_MS;
  }

  get(sid, callback) {
    try {
      const row = this.getStatement.get(sid, Date.now());
      callback(null, row ? JSON.parse(row.data) : null);
    } catch (err) {
      callback(err);
    }
  }

  set(sid, sessionData, callback = () => {}) {
    try {
      this.setStatement.run(sid, JSON.stringify(sessionData), SqliteSessionStore.expiresAt(sessionData));
      callback(null);
    } catch (err) {
      callback(err);
    }
  }

  touch(sid, sessionData, callback = () => {}) {
    try {
      this.touchStatement.run(SqliteSessionStore.expiresAt(sessionData), sid);
      callback(null);
    } catch (err) {
      callback(err);
    }
  }

  destroy(sid, callback = () => {}) {
    try {
      this.destroyStatement.run(sid);
      callback(null);
    } catch (err) {
      callback(err);
    }
  }

  cleanup() {
    this.cleanupStatement.run(Date.now());
  }
}

module.exports = { SqliteSessionStore };
