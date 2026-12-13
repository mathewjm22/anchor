-- migrations/0001_init.sql
CREATE TABLE IF NOT EXISTS entries (
  id TEXT PRIMARY KEY,
  timestamp TEXT NOT NULL,
  date_str TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('thought', 'quarantine')),
  mood_id INTEGER NOT NULL,
  mood_label TEXT NOT NULL,
  mood REAL NOT NULL,
  suds INTEGER NOT NULL,
  triggers_json TEXT NOT NULL DEFAULT '[]',
  text TEXT NOT NULL,
  ai_feedback_json TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_entries_date_str ON entries(date_str);
CREATE INDEX IF NOT EXISTS idx_entries_timestamp ON entries(timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_entries_deleted_at ON entries(deleted_at);
