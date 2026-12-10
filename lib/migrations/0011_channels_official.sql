-- QUASAR official group channels and drop-in voice rooms.
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS parent_code  TEXT;
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS channel_type TEXT NOT NULL DEFAULT 'text'
  CHECK (channel_type IN ('text', 'voice'));

CREATE INDEX IF NOT EXISTS rooms_parent_code_idx ON rooms(parent_code)
  WHERE parent_code IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS rooms_parent_channel_name_idx
  ON rooms(parent_code, lower(name)) WHERE parent_code IS NOT NULL;
