-- Store attendance session notes that were previously kept only in process memory.
ALTER TABLE attendance_sessions ADD COLUMN IF NOT EXISTS notes TEXT;
