-- Staff, gifted Nitro, site-wide bans and push notifications.

-- Staff is a global role like the owner flag: decided on the server, never
-- accepted from client input. Seeded from SITE_STAFF_USERNAMES.
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_staff BOOLEAN NOT NULL DEFAULT false;

-- Nitro is no longer automatic. Owner and staff hold it by virtue of their
-- role; everybody else needs it gifted.
ALTER TABLE users ADD COLUMN IF NOT EXISTS has_nitro BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS nitro_gifted_by BIGINT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS nitro_gifted_at TIMESTAMPTZ;

-- Remember where a session came from, so an IP ban can cover the person.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS ip TEXT;

-- Site-wide bans. A row targets an account, an IP, or both. expires_at NULL
-- means permanent. Bans are kept (lifted_at) so there is an audit trail.
CREATE TABLE IF NOT EXISTS site_bans (
  id         BIGSERIAL PRIMARY KEY,
  user_id    BIGINT      REFERENCES users(id) ON DELETE CASCADE,
  ip         TEXT,
  reason     TEXT        NOT NULL DEFAULT '',
  banned_by  BIGINT      REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ,
  lifted_at  TIMESTAMPTZ,
  lifted_by  BIGINT      REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS site_bans_user_idx ON site_bans(user_id) WHERE lifted_at IS NULL;
CREATE INDEX IF NOT EXISTS site_bans_ip_idx ON site_bans(ip) WHERE lifted_at IS NULL;

-- Web Push subscriptions, one row per browser/device endpoint.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id         BIGSERIAL PRIMARY KEY,
  user_id    BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint   TEXT        NOT NULL UNIQUE,
  p256dh     TEXT        NOT NULL,
  auth       TEXT        NOT NULL,
  user_agent TEXT        NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_subs_user_idx ON push_subscriptions(user_id);

-- Server-generated settings (the VAPID key pair lives here, so nobody has to
-- paste keys into Netlify for notifications to work).
CREATE TABLE IF NOT EXISTS app_settings (
  key        TEXT PRIMARY KEY,
  value      TEXT        NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
