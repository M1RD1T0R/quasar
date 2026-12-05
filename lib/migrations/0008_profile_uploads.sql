-- Profile pictures and banner pictures can be larger than ordinary chat files.
-- Keeping the purpose on each upload lets the server enforce separate limits
-- and quotas without raising the database-safe limit for every attachment.
ALTER TABLE uploads ADD COLUMN IF NOT EXISTS purpose TEXT NOT NULL DEFAULT 'file';
ALTER TABLE upload_parts ADD COLUMN IF NOT EXISTS purpose TEXT NOT NULL DEFAULT 'file';

CREATE INDEX IF NOT EXISTS uploads_user_purpose_idx ON uploads(user_id, purpose);

