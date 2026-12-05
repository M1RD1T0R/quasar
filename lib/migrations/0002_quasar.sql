-- QUASAR: social + rich-messaging layer.
-- Adds friends, profiles/presence, threads, attachments, pins, edits, roles,
-- moderation, invites, bookmarks, polls, custom emoji and full-text search.
-- Never edit an applied migration — add a new numbered file instead.

-- ── profiles & presence ────────────────────────────────────────────────────
ALTER TABLE users ADD COLUMN IF NOT EXISTS bio          TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS pronouns     TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS banner       TEXT NOT NULL DEFAULT '#7c5cff';
ALTER TABLE users ADD COLUMN IF NOT EXISTS status       TEXT NOT NULL DEFAULT 'online';
ALTER TABLE users ADD COLUMN IF NOT EXISTS status_text  TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS status_emoji TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_key   TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS prefs        JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at   TIMESTAMPTZ;

-- ── sessions: device list ──────────────────────────────────────────────────
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS user_agent TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_used  TIMESTAMPTZ NOT NULL DEFAULT now();

-- ── friends & blocks ───────────────────────────────────────────────────────
-- One row per ordered pair. 'blocked' is owned by requester_id.
CREATE TABLE IF NOT EXISTS friendships (
  id           BIGSERIAL PRIMARY KEY,
  requester_id BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  addressee_id BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  state        TEXT        NOT NULL DEFAULT 'pending',  -- pending | accepted | blocked
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (requester_id, addressee_id),
  CHECK (requester_id <> addressee_id)
);
CREATE INDEX IF NOT EXISTS friendships_addressee_idx ON friendships(addressee_id, state);
CREATE INDEX IF NOT EXISTS friendships_requester_idx ON friendships(requester_id, state);

-- ── rooms: group metadata ──────────────────────────────────────────────────
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS topic     TEXT NOT NULL DEFAULT '';
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS icon      TEXT NOT NULL DEFAULT '';
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS slowmode  INTEGER NOT NULL DEFAULT 0;
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS owner_id  BIGINT REFERENCES users(id) ON DELETE SET NULL;
UPDATE rooms SET owner_id = created_by WHERE owner_id IS NULL;

-- ── membership: roles, nicknames, notification level, timeouts ─────────────
ALTER TABLE room_members ADD COLUMN IF NOT EXISTS role       TEXT NOT NULL DEFAULT 'member';
ALTER TABLE room_members ADD COLUMN IF NOT EXISTS nickname   TEXT NOT NULL DEFAULT '';
ALTER TABLE room_members ADD COLUMN IF NOT EXISTS notify     TEXT NOT NULL DEFAULT 'all';
ALTER TABLE room_members ADD COLUMN IF NOT EXISTS muted_until TIMESTAMPTZ;
ALTER TABLE room_members ADD COLUMN IF NOT EXISTS last_mention_seq BIGINT NOT NULL DEFAULT 0;
UPDATE room_members m SET role = 'owner'
  FROM rooms r WHERE r.id = m.room_id AND r.owner_id = m.user_id AND m.role = 'member';

CREATE TABLE IF NOT EXISTS room_bans (
  room_id    BIGINT      NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id    BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  banned_by  BIGINT      REFERENCES users(id) ON DELETE SET NULL,
  reason     TEXT        NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, user_id)
);

CREATE TABLE IF NOT EXISTS invites (
  code       TEXT        PRIMARY KEY,
  room_id    BIGINT      NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  created_by BIGINT      REFERENCES users(id) ON DELETE SET NULL,
  uses       INTEGER     NOT NULL DEFAULT 0,
  max_uses   INTEGER,
  expires_at TIMESTAMPTZ,
  revoked    BOOLEAN     NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS invites_room_idx ON invites(room_id);

-- ── threads ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS threads (
  id              BIGSERIAL PRIMARY KEY,
  room_id         BIGINT      NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  root_message_id BIGINT      REFERENCES messages(id) ON DELETE SET NULL,
  name            TEXT        NOT NULL,
  created_by      BIGINT      REFERENCES users(id) ON DELETE SET NULL,
  archived        BOOLEAN     NOT NULL DEFAULT false,
  seq             BIGINT      NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS threads_room_idx ON threads(room_id, last_message_at DESC);

-- ── messages: edits, deletes, pins, threads, mentions, attachments, search ──
ALTER TABLE messages ADD COLUMN IF NOT EXISTS edited_at        TIMESTAMPTZ;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS deleted_at       TIMESTAMPTZ;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS deleted_by       BIGINT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS pinned_at        TIMESTAMPTZ;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS pinned_by        BIGINT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS thread_id        BIGINT REFERENCES threads(id) ON DELETE CASCADE;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS kind             TEXT NOT NULL DEFAULT 'chat';
ALTER TABLE messages ADD COLUMN IF NOT EXISTS meta             JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS mentions         BIGINT[] NOT NULL DEFAULT '{}';
ALTER TABLE messages ADD COLUMN IF NOT EXISTS mention_everyone BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS attachments      JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_count      INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS messages_thread_idx ON messages(thread_id, seq);
CREATE INDEX IF NOT EXISTS messages_pins_idx   ON messages(room_id, pinned_at) WHERE pinned_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS messages_mentions_idx ON messages USING GIN (mentions);

-- Full-text search over live message bodies.
ALTER TABLE messages ADD COLUMN IF NOT EXISTS search_tsv tsvector
  GENERATED ALWAYS AS (to_tsvector('english', coalesce(body, ''))) STORED;
CREATE INDEX IF NOT EXISTS messages_search_idx ON messages USING GIN (search_tsv);

CREATE TABLE IF NOT EXISTS message_edits (
  id         BIGSERIAL PRIMARY KEY,
  message_id BIGINT      NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  body       TEXT        NOT NULL,
  at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS message_edits_msg_idx ON message_edits(message_id, at DESC);

-- ── bookmarks ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS bookmarks (
  user_id    BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_id BIGINT      NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, message_id)
);

-- ── polls ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS poll_votes (
  message_id BIGINT  NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id    BIGINT  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  option     INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id, option)
);

-- ── custom emoji ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS custom_emoji (
  id         BIGSERIAL PRIMARY KEY,
  room_id    BIGINT      NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  name       TEXT        NOT NULL,
  blob_key   TEXT        NOT NULL,
  created_by BIGINT      REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (room_id, name)
);

-- ── moderation audit trail ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS audit_log (
  id         BIGSERIAL PRIMARY KEY,
  room_id    BIGINT      NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  actor_id   BIGINT      REFERENCES users(id) ON DELETE SET NULL,
  action     TEXT        NOT NULL,
  target_id  BIGINT,
  detail     JSONB       NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_room_idx ON audit_log(room_id, created_at DESC);

-- ── uploaded files ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS uploads (
  key        TEXT        PRIMARY KEY,
  room_id    BIGINT      REFERENCES rooms(id) ON DELETE CASCADE,
  user_id    BIGINT      REFERENCES users(id) ON DELETE SET NULL,
  filename   TEXT        NOT NULL,
  mime       TEXT        NOT NULL,
  size       INTEGER     NOT NULL,
  width      INTEGER,
  height     INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS uploads_room_idx ON uploads(room_id);
