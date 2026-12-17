ALTER TABLE assets ADD COLUMN last_counted_at timestamptz;
ALTER TABLE assets ADD COLUMN written_off_at timestamptz;
ALTER TABLE assets ADD COLUMN write_off_cause text;
ALTER TABLE assets ADD COLUMN ledger_posted_at timestamptz;
