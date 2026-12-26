-- migrations/0006_dbt_checkin.sql
ALTER TABLE entries ADD COLUMN quality_of_life INTEGER;
ALTER TABLE entries ADD COLUMN self_harm_urge INTEGER DEFAULT 0;
ALTER TABLE entries ADD COLUMN harm_others_urge INTEGER DEFAULT 0;
ALTER TABLE entries ADD COLUMN gratitude_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE entries ADD COLUMN affirmations_json TEXT NOT NULL DEFAULT '[]';
