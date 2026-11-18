// SQLite storage using Node's built-in driver (no native dependencies).
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'giftmas.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS members (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  photo         TEXT,
  emoji         TEXT NOT NULL DEFAULT '🎄',
  color         TEXT NOT NULL DEFAULT '#c0392b',
  password_hash TEXT,
  token_version INTEGER NOT NULL DEFAULT 1,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS gifts (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  recipient_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  created_by    INTEGER REFERENCES members(id) ON DELETE SET NULL,
  title         TEXT NOT NULL,
  notes         TEXT NOT NULL DEFAULT '',
  link          TEXT NOT NULL DEFAULT '',
  color         TEXT NOT NULL DEFAULT '',
  size          TEXT NOT NULL DEFAULT '',
  price         REAL,
  priority      INTEGER NOT NULL DEFAULT 2,
  image         TEXT,
  secret        INTEGER NOT NULL DEFAULT 0,  -- 1 = added by someone else, hidden from recipient
  claimed_by    INTEGER REFERENCES members(id) ON DELETE SET NULL,
  status        TEXT NOT NULL DEFAULT 'libre', -- libre | reservado | comprado | envuelto
  withdrawn     INTEGER NOT NULL DEFAULT 0,  -- recipient removed it after someone claimed it
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS gifts_recipient ON gifts(recipient_id);

-- Family members chipping in on a gift someone else claimed ("a medias")
CREATE TABLE IF NOT EXISTS gift_helpers (
  gift_id   INTEGER NOT NULL REFERENCES gifts(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (gift_id, member_id)
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);

function getSetting(key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, String(value));
}

module.exports = { db, DATA_DIR, UPLOAD_DIR, getSetting, setSetting };
