-- Celebrate a gifted BOOST once, including when the recipient was offline.
ALTER TABLE users ADD COLUMN IF NOT EXISTS boost_unlock_seen_at TIMESTAMPTZ;

-- Existing BOOST holders already received it before this animation existed.
-- Do not replay old unlocks after the update.
UPDATE users
   SET boost_unlock_seen_at = COALESCE(nitro_gifted_at, now())
 WHERE has_nitro AND boost_unlock_seen_at IS NULL;
