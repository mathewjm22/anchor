-- migrations/0008_entry_emotions.sql
ALTER TABLE entries ADD COLUMN emotions_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE entries ADD COLUMN emotion_details_json TEXT NOT NULL DEFAULT '[]';
