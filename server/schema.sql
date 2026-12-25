PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 2 AND 80),
  company TEXT NOT NULL DEFAULT '',
  region TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  email_verified INTEGER NOT NULL DEFAULT 0 CHECK(email_verified IN (0,1)),
  admin_verified_at INTEGER,
  yandex_id TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE TABLE IF NOT EXISTS email_tokens (
  token_digest TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK(purpose IN ('verify')),
  expires_at INTEGER NOT NULL,
  dashboard_requested INTEGER NOT NULL DEFAULT 0 CHECK(dashboard_requested IN (0,1))
) STRICT;

CREATE TABLE IF NOT EXISTS sessions (
  token_digest TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  admin_verified_at INTEGER
) STRICT;
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS sessions_expiration ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS programs (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS favorites (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  program_id TEXT NOT NULL REFERENCES programs(id),
  PRIMARY KEY(user_id, program_id)
) STRICT;

CREATE TABLE IF NOT EXISTS applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  program_id TEXT NOT NULL REFERENCES programs(id),
  title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 120),
  description TEXT NOT NULL CHECK(length(description)<=4000),
  amount INTEGER NOT NULL CHECK(amount>=0),
  status TEXT NOT NULL CHECK(status IN ('draft','review')),
  updated_at TEXT NOT NULL,
  UNIQUE(user_id, program_id)
) STRICT;

CREATE TABLE IF NOT EXISTS bookings (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  day INTEGER NOT NULL CHECK(day BETWEEN 11 AND 15),
  time TEXT NOT NULL CHECK(time IN ('10:00','12:30','15:00','17:30')),
  UNIQUE(day,time)
) STRICT;

CREATE TABLE IF NOT EXISTS notices (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  path TEXT NOT NULL,
  seen INTEGER NOT NULL DEFAULT 0 CHECK(seen IN (0,1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX IF NOT EXISTS notices_user ON notices(user_id, id DESC);

CREATE TABLE IF NOT EXISTS recovery_codes (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  code_digest TEXT NOT NULL,
  issued_at INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS expert_slots (
  day INTEGER NOT NULL,
  time TEXT NOT NULL,
  confirmed INTEGER NOT NULL DEFAULT 0 CHECK(confirmed IN (0,1)),
  PRIMARY KEY(day,time)
) STRICT;

CREATE TABLE IF NOT EXISTS activity_tracking (
  id INTEGER PRIMARY KEY CHECK(id=1),
  started_at INTEGER NOT NULL
) STRICT;
INSERT OR IGNORE INTO activity_tracking (id,started_at) VALUES (1,unixepoch()*1000);

CREATE TABLE IF NOT EXISTS user_activity (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('login','verify','favorite_added','favorite_removed',
    'application_saved','application_ready','application_removed')),
  occurred_at INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS user_activity_time ON user_activity(occurred_at);
CREATE INDEX IF NOT EXISTS user_activity_user_time ON user_activity(user_id,occurred_at DESC);
CREATE INDEX IF NOT EXISTS users_created_at ON users(created_at);

-- One complete HTML audit per publication origin, plus compact summaries of recent runs.
CREATE TABLE IF NOT EXISTS search_reports (
  origin TEXT PRIMARY KEY,
  checked_at TEXT NOT NULL,
  report TEXT NOT NULL,
  history TEXT NOT NULL
) STRICT;
