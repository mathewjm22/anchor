-- migrations/0003_tts_usage.sql
CREATE TABLE IF NOT EXISTS tts_usage (
  month_key TEXT PRIMARY KEY,
  chars_used INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
