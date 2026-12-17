// Database migrations: the steps that build the database, in order.
//
// Rules:
// - Never change or remove a migration that has been released: databases that already
//   ran it would not run it again. To change something, ADD a new migration at the end.
// - Each migration runs inside a transaction (see ./index.js).
// - up(db, { dataDir }) gets the folder the database file is in (null for an in-memory database).

const fs = require('fs');
const path = require('path');
const { encrypt, isEncrypted } = require('../secrets');

// Reads a JSON file. Strips a "BOM" first: an invisible marker some editors (like
// Notepad) put at the start of a file, which JSON.parse does not accept.
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));

module.exports = [
  {
    name: 'create channels, bot_account and sessions tables',
    up(db) {
      db.exec(`
        -- Channels the bot has been added to.
        CREATE TABLE channels (
          twitch_id    TEXT PRIMARY KEY,
          login        TEXT NOT NULL,
          display_name TEXT NOT NULL,
          added_at     TEXT NOT NULL DEFAULT (datetime('now'))
        );

        -- The one Twitch account the bot chats with. id is always 1: there is only one row.
        CREATE TABLE bot_account (
          id            INTEGER PRIMARY KEY CHECK (id = 1),
          twitch_id     TEXT NOT NULL,
          login         TEXT NOT NULL,
          access_token  TEXT NOT NULL,
          refresh_token TEXT NOT NULL,
          updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
        );

        -- Dashboard login sessions, so you stay logged in when the server restarts.
        CREATE TABLE sessions (
          sid        TEXT PRIMARY KEY,
          data       TEXT NOT NULL,
          expires_at INTEGER NOT NULL -- milliseconds since 1970, like Date.now()
        );
        CREATE INDEX sessions_expires_at ON sessions (expires_at);
      `);
    },
  },
  {
    name: 'import data/channels.json and data/bot-token.json',
    up(db, { dataDir }) {
      // Before v0.4.0 this data was saved in JSON files next to the database. Copy it in
      // once, then rename the files to .bak (kept as a backup, no longer used).
      if (!dataDir) return;
      const channelsFile = path.join(dataDir, 'channels.json');
      if (fs.existsSync(channelsFile)) {
        const insert = db.prepare(
          'INSERT OR IGNORE INTO channels (twitch_id, login, display_name, added_at) VALUES (?, ?, ?, ?)',
        );
        // SQLite's datetime format: "2026-12-16 14:20:00" (the JSON had "2026-12-16T14:20:00.000Z").
        const toSqliteTime = (iso) => new Date(iso || Date.now()).toISOString().replace('T', ' ').slice(0, 19);
        for (const c of readJson(channelsFile)) {
          insert.run(c.id, c.login, c.displayName, toSqliteTime(c.addedAt));
        }
        fs.renameSync(channelsFile, `${channelsFile}.bak`);
        console.log('Database: imported data/channels.json (renamed to channels.json.bak)');
      }

      const tokenFile = path.join(dataDir, 'bot-token.json');
      if (fs.existsSync(tokenFile)) {
        const t = readJson(tokenFile);
        db.prepare(
          'INSERT INTO bot_account (id, twitch_id, login, access_token, refresh_token) VALUES (1, ?, ?, ?, ?)',
        ).run(t.botId, t.botLogin, t.accessToken, t.refreshToken);
        fs.renameSync(tokenFile, `${tokenFile}.bak`);
        console.log('Database: imported data/bot-token.json (renamed to bot-token.json.bak)');
      }
    },
  },
  {
    name: 'create commands table',
    up(db) {
      db.exec(`
        -- Custom chat commands, per channel. Made on the dashboard or with !command in chat.
        -- No link to the channels table on purpose: a streamer who removes the bot and
        -- adds it back later still has their commands.
        CREATE TABLE commands (
          channel_id TEXT    NOT NULL,            -- Twitch id of the channel
          name       TEXT    NOT NULL,            -- lowercase, without "!"
          response   TEXT    NOT NULL,            -- what the bot says; may contain {user} etc.
          enabled    INTEGER NOT NULL DEFAULT 1,  -- 1 = on, 0 = off
          use_count  INTEGER NOT NULL DEFAULT 0,
          created_by TEXT    NOT NULL,            -- Twitch login of whoever added it
          created_at TEXT    NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT    NOT NULL DEFAULT (datetime('now')),
          PRIMARY KEY (channel_id, name)
        );
      `);
    },
  },
  {
    name: 'encrypt bot account tokens',
    up(db) {
      // Before v0.4.0 the bot's tokens were stored as plain text. Encrypt them with
      // TOKEN_ENCRYPTION_KEY (see src/secrets.js). Without a bot account, nothing to do.
      const row = db.prepare('SELECT access_token, refresh_token FROM bot_account WHERE id = 1').get();
      if (!row) return;
      const secure = (value) => (isEncrypted(value) ? value : encrypt(value));
      db.prepare('UPDATE bot_account SET access_token = ?, refresh_token = ? WHERE id = 1')
        .run(secure(row.access_token), secure(row.refresh_token));
    },
  },
  {
    name: 'shared chat setting per channel',
    up(db) {
      // 1 = during Shared Chat, the bot's replies only show in this channel's own chat
      //     (and it ignores commands typed in partner channels). 0 = in every channel.
      db.exec('ALTER TABLE channels ADD COLUMN shared_chat_own_only INTEGER NOT NULL DEFAULT 1');
    },
  },
  {
    name: 'command settings and regulars',
    up(db) {
      db.exec(`
        -- Seconds before a command answers again in the same channel (5 was fixed before).
        ALTER TABLE commands ADD COLUMN cooldown_seconds INTEGER NOT NULL DEFAULT 5;
        -- Who may use it, as a JSON list: ["everyone"], or groups like ["moderator","vip"].
        -- An empty list: only the streamer. The streamer can always use their commands.
        ALTER TABLE commands ADD COLUMN allowed TEXT NOT NULL DEFAULT '["everyone"]';
        -- Words that also trigger the command without "!", as a JSON list.
        ALTER TABLE commands ADD COLUMN keywords TEXT NOT NULL DEFAULT '[]';

        -- Regulars: viewers a streamer marked as regular, per channel. Commands can be
        -- limited to them. By Twitch name (lowercase).
        CREATE TABLE regulars (
          channel_id TEXT NOT NULL,                       -- Twitch id of the channel
          login      TEXT NOT NULL,                       -- Twitch name of the regular
          added_by   TEXT NOT NULL,                       -- Twitch name of whoever added them
          added_at   TEXT NOT NULL DEFAULT (datetime('now')),
          PRIMARY KEY (channel_id, login)
        );
      `);
    },
  },
  {
    name: 'built-in commands on/off per channel',
    up(db) {
      db.exec(`
        -- Built-in commands (!ping, !uptime, ...) are on unless a row here says otherwise.
        -- Their texts are fixed: a streamer can only turn them on or off.
        CREATE TABLE builtin_commands (
          channel_id TEXT    NOT NULL,  -- Twitch id of the channel
          name       TEXT    NOT NULL,  -- e.g. "uptime" (see src/bot/builtinCommands.js)
          enabled    INTEGER NOT NULL,  -- 1 = on, 0 = off
          PRIMARY KEY (channel_id, name)
        );
      `);
    },
  },
  {
    name: 'built-in command settings',
    up(db) {
      // Like custom commands, but the text stays fixed. NULL = the command's default
      // (see src/bot/builtinCommands.js).
      db.exec(`
        ALTER TABLE builtin_commands ADD COLUMN cooldown_seconds INTEGER;
        ALTER TABLE builtin_commands ADD COLUMN allowed TEXT;   -- JSON list, like commands.allowed
        ALTER TABLE builtin_commands ADD COLUMN keywords TEXT;  -- JSON list, like commands.keywords
        ALTER TABLE builtin_commands ADD COLUMN use_count INTEGER NOT NULL DEFAULT 0;
      `);
    },
  },
  // Steps 9 to 11 were made on GitHub at the same time as steps 7 and 8 here (as 7 to 9
  // there); they come after ours, because the local database had already run 7 and 8.
  {
    name: 'moderators table',
    up(db) {
      db.exec(`
        -- Dashboard moderators: people a streamer lets help manage their channel on the
        -- dashboard. Separate from Twitch's own moderators. See src/moderatorStore.js.
        CREATE TABLE moderators (
          channel_id           TEXT NOT NULL, -- Twitch id of the streamer's channel
          channel_login        TEXT NOT NULL, -- the streamer's Twitch name, for /<name>/ addresses
          channel_display_name TEXT NOT NULL,
          moderator_login      TEXT NOT NULL, -- Twitch name of the moderator (lowercase)
          moderator_id         TEXT,          -- their Twitch id, saved the first time they log in
          permissions          TEXT NOT NULL DEFAULT '["commands"]', -- JSON list, see PERMISSIONS
          added_by             TEXT NOT NULL,
          added_at             TEXT NOT NULL DEFAULT (datetime('now')),
          PRIMARY KEY (channel_id, moderator_login)
        );
        CREATE INDEX moderators_login ON moderators (moderator_login);
        CREATE INDEX moderators_id ON moderators (moderator_id);
      `);
    },
  },
  {
    name: 'streamer profile picture for moderators',
    up(db) {
      // The streamer's Twitch profile picture, shown to their moderators in the footer and
      // the channel bar. Saved when the streamer adds a moderator or logs in. '' = none yet.
      db.exec("ALTER TABLE moderators ADD COLUMN channel_profile_image_url TEXT NOT NULL DEFAULT ''");
    },
  },
  {
    name: 'event messages table',
    up(db) {
      db.exec(`
        -- What the bot does on a Twitch event (follow, sub, raid, ...), per channel. A row
        -- only exists once the streamer changed something: until then the defaults in
        -- src/bot/eventStore.js count. No link to channels, like commands.
        CREATE TABLE event_messages (
          channel_id      TEXT    NOT NULL,
          type            TEXT    NOT NULL,            -- see EVENT_TYPES in eventStore.js
          enabled         INTEGER NOT NULL,
          message         TEXT    NOT NULL,            -- may contain {user}, {months}, ...
          min_amount      INTEGER NOT NULL DEFAULT 0,  -- cheer: least bits, raid: least viewers
          discord_webhook TEXT    NOT NULL DEFAULT '', -- online only: encrypted Discord webhook address
          updated_at      TEXT    NOT NULL DEFAULT (datetime('now')),
          PRIMARY KEY (channel_id, type)
        );
      `);
    },
  },
  {
    name: 'allowed users table',
    up(db) {
      db.exec(`
        -- Extra Twitch accounts that may log in and add the bot to their channel, added by
        -- a bot admin on /admin. Next to DASHBOARD_ALLOWED_USERS in .env, which still counts.
        -- Admins (BOT_ADMINS) stay in .env only.
        CREATE TABLE allowed_users (
          login    TEXT PRIMARY KEY,                   -- Twitch name, lowercase
          added_by TEXT NOT NULL,                      -- the admin who added it
          added_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
    },
  },
  {
    name: 'command timers',
    up(db) {
      db.exec(`
        -- A custom command can also be posted by the bot on its own (see src/bot/timers.js):
        -- every timer_minutes minutes, once at least timer_messages chat messages were sent
        -- since its last post. 0 minutes = no timer. timer_live_only 1: only while live.
        ALTER TABLE commands ADD COLUMN timer_minutes   INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE commands ADD COLUMN timer_messages  INTEGER NOT NULL DEFAULT 5;
        ALTER TABLE commands ADD COLUMN timer_live_only INTEGER NOT NULL DEFAULT 1;
      `);
    },
  },
  {
    name: 'streamer permissions and time zone',
    up(db) {
      db.exec(`
        -- A streamer's own Twitch login with extra permissions (see src/streamerTokens.js),
        -- asked when they log in: follows without making the bot a moderator, and
        -- variables like {subs} and {goal}. Tokens are encrypted, like the bot's.
        CREATE TABLE streamer_tokens (
          channel_id    TEXT PRIMARY KEY,               -- the streamer's Twitch id
          login         TEXT NOT NULL,
          access_token  TEXT NOT NULL,                  -- encrypted
          refresh_token TEXT NOT NULL,                  -- encrypted
          scopes        TEXT NOT NULL DEFAULT '[]',     -- JSON list of the permissions given
          updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
        );

        -- The streamer's time zone, for {time}, {date} and {countdown}. '' = the server's.
        ALTER TABLE channels ADD COLUMN timezone TEXT NOT NULL DEFAULT '';

        -- Everyone logs in again, so streamers are asked for the new permissions.
        DELETE FROM sessions;
      `);
    },
  },
  {
    name: 'counters and quotes',
    up(db) {
      db.exec(`
        -- Counters, per channel (see src/bot/counterStore.js): !deaths shows one,
        -- !deaths +1 changes it, {counter:deaths} shows it in any text.
        CREATE TABLE counters (
          channel_id TEXT    NOT NULL,
          name       TEXT    NOT NULL,                       -- without "!", like command names
          value      INTEGER NOT NULL DEFAULT 0,
          response   TEXT    NOT NULL DEFAULT '{name}: {value}',
          allowed    TEXT    NOT NULL DEFAULT '["moderator"]', -- who may change it in chat
          created_by TEXT    NOT NULL,
          created_at TEXT    NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT    NOT NULL DEFAULT (datetime('now')),
          PRIMARY KEY (channel_id, name)
        );

        -- Quotes, per channel (see src/bot/quoteStore.js), numbered 1, 2, 3, ...
        CREATE TABLE quotes (
          channel_id TEXT    NOT NULL,
          number     INTEGER NOT NULL,
          text       TEXT    NOT NULL,
          game       TEXT    NOT NULL DEFAULT '',             -- the game when it was added
          added_by   TEXT    NOT NULL,
          added_at   TEXT    NOT NULL DEFAULT (datetime('now')),
          PRIMARY KEY (channel_id, number)
        );
      `);
      // Moderators who may manage commands may also manage the new counters and quotes.
      const rows = db.prepare('SELECT rowid, permissions FROM moderators').all();
      const update = db.prepare('UPDATE moderators SET permissions = ? WHERE rowid = ?');
      for (const row of rows) {
        const permissions = JSON.parse(row.permissions);
        if (!permissions.includes('commands')) continue;
        const order = ['commands', 'regulars', 'counters', 'quotes', 'chat', 'settings'];
        const more = [...new Set([...permissions, 'counters', 'quotes'])];
        update.run(JSON.stringify(order.filter((p) => more.includes(p))), row.rowid);
      }
    },
  },
  {
    name: 'moderation filters',
    up(db) {
      db.exec(`
        -- Moderation filters per channel (see src/bot/moderationStore.js): links, caps,
        -- banned words, emote spam. A row only exists once the streamer changed something:
        -- until then the defaults in moderationStore.js count (every filter off).
        CREATE TABLE moderation_filters (
          channel_id TEXT    NOT NULL,
          type       TEXT    NOT NULL,              -- see FILTERS in moderationStore.js
          enabled    INTEGER NOT NULL,
          settings   TEXT    NOT NULL,              -- JSON, different per type
          updated_at TEXT    NOT NULL DEFAULT (datetime('now')),
          PRIMARY KEY (channel_id, type)
        );
      `);
    },
  },
  {
    name: 'moderation offences',
    up(db) {
      db.exec(`
        -- How often someone broke a moderation rule (see addStrike() in
        -- src/bot/moderationStore.js), for the punishment ladder: first time, second time...
        CREATE TABLE moderation_strikes (
          channel_id TEXT    NOT NULL,
          user_id    TEXT    NOT NULL,
          rule       TEXT    NOT NULL,              -- e.g. "caps", "links:other", "words:<list id>"
          count      INTEGER NOT NULL,
          last_at    INTEGER NOT NULL,              -- milliseconds since 1970
          PRIMARY KEY (channel_id, user_id, rule)
        );
      `);
    },
  },
  {
    name: 'command aliases',
    up(db) {
      db.exec(`
        -- Other names for a command (see src/bot/aliasStore.js): !dc does what !discord does.
        -- target: a custom command or a built-in.
        CREATE TABLE command_aliases (
          channel_id TEXT NOT NULL,
          alias      TEXT NOT NULL,
          target     TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          PRIMARY KEY (channel_id, alias)
        );
        CREATE INDEX command_aliases_target ON command_aliases (channel_id, target);
      `);
    },
  },
];
