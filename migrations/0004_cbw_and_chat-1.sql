-- migrations/0004_cbw_and_chat.sql
CREATE TABLE IF NOT EXISTS cbw_worksheets (
  id TEXT PRIMARY KEY,
  entry_id TEXT,
  situation TEXT NOT NULL,
  stuck_point TEXT NOT NULL,
  stuck_point_belief INTEGER NOT NULL DEFAULT 50,
  emotions_before_json TEXT NOT NULL DEFAULT '[]',
  challenging_answers_json TEXT NOT NULL DEFAULT '{}',
  problematic_patterns_json TEXT NOT NULL DEFAULT '[]',
  alt_thoughts_json TEXT NOT NULL DEFAULT '[]',
  rerated_belief INTEGER NOT NULL DEFAULT 50,
  emotions_after_json TEXT NOT NULL DEFAULT '[]',
  ai_feedback_json TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_cbw_created_at ON cbw_worksheets(created_at DESC);

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  context_type TEXT NOT NULL CHECK (context_type IN ('entry', 'cbw')),
  context_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_chat_context ON chat_messages(context_type, context_id, created_at ASC);
