import assert from 'node:assert/strict';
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
