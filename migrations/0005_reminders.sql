-- migrations/0005_reminders.sql
CREATE TABLE IF NOT EXISTS reminders (
  id TEXT PRIMARY KEY,
  entry_id TEXT,
  mood_label TEXT NOT NULL,
  suds INTEGER NOT NULL,
  entry_snippet TEXT NOT NULL DEFAULT '',
  send_at TEXT NOT NULL,
  sent_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_reminders_due ON reminders(sent_at, send_at);
