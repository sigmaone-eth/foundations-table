CREATE TABLE IF NOT EXISTS bugs (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'read', 'archived')),
  text TEXT NOT NULL,
  page TEXT NOT NULL DEFAULT '',
  ua TEXT NOT NULL DEFAULT '',
  build TEXT NOT NULL DEFAULT '',
  context TEXT NOT NULL DEFAULT '',
  console_json TEXT NOT NULL DEFAULT '[]',
  requests_json TEXT NOT NULL DEFAULT '[]',
  clicks_json TEXT NOT NULL DEFAULT '[]',
  boxes_json TEXT NOT NULL DEFAULT '[]',
  has_shot INTEGER NOT NULL DEFAULT 0 CHECK (has_shot IN (0, 1))
);
CREATE INDEX IF NOT EXISTS bugs_created ON bugs (created_at DESC);

CREATE TABLE IF NOT EXISTS hits (
  kind TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS hits_lookup ON hits (kind, ip_hash, at);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  expires INTEGER NOT NULL
);
