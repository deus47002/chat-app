const Database = require("better-sqlite3");
const db = new Database("chat.db");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    last_seen INTEGER,
    avatar TEXT
  );
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_id INTEGER NOT NULL,
    receiver_id INTEGER NOT NULL,
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    is_read INTEGER DEFAULT 0
  );
`);

// Add avatar column if upgrading existing DB
try {
  db.exec("ALTER TABLE users ADD COLUMN avatar TEXT");
} catch (e) {
  // Column already exists, ignore
}

module.exports = db;