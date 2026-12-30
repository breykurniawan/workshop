-- 003_live.sql: Tambah kolom work_mode di projects untuk membedakan tipe pekerjaan
-- Jalankan setelah 001_live.sql dan 002_whatsapp.sql

ALTER TABLE projects ADD COLUMN IF NOT EXISTS work_mode TEXT DEFAULT 'bengkel_lapangan';

COMMENT ON COLUMN projects.work_mode IS 'bengkel | bengkel_lapangan | lapangan';

-- Opsional: index untuk filter cepat
CREATE INDEX IF NOT EXISTS idx_projects_work_mode ON projects(work_mode);

-- Backfill: project yang sudah ada, set default 'bengkel_lapangan'
UPDATE projects SET work_mode = 'bengkel_lapangan' WHERE work_mode IS NULL;