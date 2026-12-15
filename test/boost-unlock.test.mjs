import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { boostUnlockPending } from '../lib/core.mjs';

const giftedAt = '2026-12-11T12:00:00.000Z';

assert.equal(boostUnlockPending({ has_nitro: false, nitro_gifted_at: giftedAt }), false);
assert.equal(boostUnlockPending({ has_nitro: true, nitro_gifted_at: giftedAt }), true);
assert.equal(boostUnlockPending({
  has_nitro: true,
  nitro_gifted_at: giftedAt,
  boost_unlock_seen_at: '2026-12-11T12:01:00.000Z',
}), false);
assert.equal(boostUnlockPending({
  has_nitro: true,
  nitro_gifted_at: giftedAt,
  boost_unlock_seen_at: '2026-12-11T11:59:00.000Z',
}), true);

console.log('BOOST unlock state checks passed.');

// The celebration is intentionally fixed-duration: its generated sound and CSS
// timeline must stay on the same 4.8-second beat after future UI edits.
const modalsSource = readFileSync(new URL('../public/js/modals.js', import.meta.url), 'utf8');
const stylesSource = readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');
assert.match(modalsSource, /const BOOST_UNLOCK_DURATION_MS = 4800;/);
assert.match(modalsSource, /const duration = BOOST_UNLOCK_SOUND_SECONDS;/);
assert.match(modalsSource, /completeBoostUnlock\(\);/);
assert.match(stylesSource, /--boost-duration: 4\.8s;/);
assert.match(stylesSource, /boost-confetti-flight/);
console.log('BOOST celebration source contract passed.');
