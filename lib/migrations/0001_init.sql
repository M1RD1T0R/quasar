-- Campfire schema. Applied automatically by Netlify on deploy, and by
-- `npm run migrate` locally. Never edit an applied migration — add a new one.

CREATE TABLE IF NOT EXISTS users (
  id            BIGSERIAL PRIMARY KEY,
  username      TEXT        NOT NULL UNIQUE,
  password_hash TEXT        NOT NULL,
  display_name  TEXT        NOT NULL,
  emoji         TEXT        NOT NULL,
  color         TEXT        NOT NULL DEFAULT '#ff8a5b',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Only the SHA-256 of a session token is stored, never the token itself.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT        PRIMARY KEY,
  user_id    BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS rooms (
  id         BIGSERIAL PRIMARY KEY,
  code       TEXT        NOT NULL UNIQUE,
  name       TEXT        NOT NULL,
  kind       TEXT        NOT NULL DEFAULT 'group',   -- 'group' | 'dm'
  created_by BIGINT      REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  seq        BIGINT      NOT NULL DEFAULT 0,          -- last message sequence
  rev        BIGINT      NOT NULL DEFAULT 0           -- bumps on any change
);

CREATE TABLE IF NOT EXISTS room_members (
  room_id       BIGINT      NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id       BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_read_seq BIGINT      NOT NULL DEFAULT 0,
  last_seen     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, user_id)
);
CREATE INDEX IF NOT EXISTS room_members_user_idx ON room_members(user_id);

CREATE TABLE IF NOT EXISTS messages (
  id         BIGSERIAL PRIMARY KEY,
  room_id    BIGINT      NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  seq        BIGINT      NOT NULL,
  user_id    BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body       TEXT        NOT NULL,
  reply_to   BIGINT      REFERENCES messages(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (room_id, seq)
);
CREATE INDEX IF NOT EXISTS messages_room_seq_idx ON messages(room_id, seq);

CREATE TABLE IF NOT EXISTS reactions (
  message_id BIGINT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji      TEXT   NOT NULL,
  PRIMARY KEY (message_id, user_id, emoji)
);
CREATE INDEX IF NOT EXISTS reactions_message_idx ON reactions(message_id);

CREATE TABLE IF NOT EXISTS typing (
  room_id BIGINT      NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, user_id)
);

-- Throttles password guessing. Keyed by username and by client IP.
CREATE TABLE IF NOT EXISTS login_attempts (
  key TEXT        PRIMARY KEY,
  n   INTEGER     NOT NULL DEFAULT 0,
  at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
