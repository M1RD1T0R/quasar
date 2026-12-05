-- QUASAR: file storage inside Postgres.
-- Used when QUASAR_STORAGE=database, which is what makes the app portable to
-- hosts with no object store and no persistent disk (Render's free tier).
-- Netlify keeps using Blobs; nothing here changes that path.
CREATE TABLE IF NOT EXISTS upload_blobs (
  key        TEXT        PRIMARY KEY,
  mime       TEXT        NOT NULL DEFAULT 'application/octet-stream',
  bytes      BYTEA       NOT NULL,
  size       INTEGER     NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS upload_blobs_created_idx ON upload_blobs (created_at);
