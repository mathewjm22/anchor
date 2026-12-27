-- migrations/0007_skill_results.sql
-- The Worker also creates this table automatically (ensureSkillResultsTable), so applying this file is optional.
CREATE TABLE IF NOT EXISTS skill_results (
  id TEXT PRIMARY KEY,
  entry_id TEXT,
  skill_key TEXT NOT NULL,
  skill_name TEXT NOT NULL,
  worksheet_ref TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'checkin',
  suds_before INTEGER,
  suds_after INTEGER,
  data_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_skill_results_created ON skill_results(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_skill_results_skill ON skill_results(skill_key);
