-- Site owner: a global, server-side identity flag, separate from per-room roles.
-- It is never accepted from client input; the server sets it only for the
-- account whose username matches SITE_OWNER_USERNAME (default "M1RD1T0R").
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_owner BOOLEAN NOT NULL DEFAULT false;

-- At most one account may hold the flag.
CREATE UNIQUE INDEX IF NOT EXISTS users_single_site_owner
  ON users (is_owner) WHERE is_owner;
