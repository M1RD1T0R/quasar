-- Free Nitro for everyone.
--
-- 1. Profile banner picture. `banner` already holds a colour; `banner_key`
--    points at an uploaded image (same storage as avatars) and wins when set.
ALTER TABLE users ADD COLUMN IF NOT EXISTS banner_key TEXT;

-- 2. Chunked uploads. Netlify caps one buffered request at ~6 MB, so a big
--    file arrives as several parts that are joined server-side. Parts are
--    temporary: rows are removed once the file is assembled, and stale ones
--    are swept on the next upload.
CREATE TABLE IF NOT EXISTS upload_parts (
  id         BIGSERIAL PRIMARY KEY,
  upload_id  TEXT        NOT NULL,
  user_id    BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  part_index INT         NOT NULL,
  blob_key   TEXT        NOT NULL,
  size       INT         NOT NULL,
  filename   TEXT        NOT NULL DEFAULT 'file',
  mime       TEXT        NOT NULL,
  total_size BIGINT      NOT NULL,
  parts      INT         NOT NULL,
  room_id    BIGINT      REFERENCES rooms(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (upload_id, part_index)
);
CREATE INDEX IF NOT EXISTS upload_parts_upload_idx ON upload_parts(upload_id);
CREATE INDEX IF NOT EXISTS upload_parts_age_idx ON upload_parts(created_at);
