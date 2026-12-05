-- Usernames stay lowercase for uniqueness and login, but keep the capitalisation
-- the person typed for display, so "M1RD1T0R" does not render as "m1rd1t0r".
ALTER TABLE users ADD COLUMN IF NOT EXISTS username_display TEXT;
UPDATE users SET username_display = username WHERE username_display IS NULL;
