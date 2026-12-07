import { one } from './db.mjs';

/**
 * Voice calls and screen sharing.
 *
 * The media never touches this server: two browsers talk to each other directly
 * over WebRTC, and the socket only carries the small "signalling" messages that
 * introduce them (offer, answer, ICE candidates). That keeps calls free of the
 * owner's bandwidth and credits, and keeps the audio off the server entirely.
 */

/** STUN discovers the public address of each peer. TURN, if the owner adds one,
 *  relays media for networks that block direct connections. */
export function iceConfig() {
  const iceServers = [
    {
      urls: [
        'stun:stun.l.google.com:19302',
        'stun:stun1.l.google.com:19302',
        'stun:stun.cloudflare.com:3478',
      ],
    },
  ];
  const urls = String(process.env.TURN_URLS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (urls.length) {
    iceServers.push({
      urls,
      username: String(process.env.TURN_USERNAME || ''),
      credential: String(process.env.TURN_CREDENTIAL || ''),
    });
  }
  return { iceServers, turn: urls.length > 0, screenShare: true };
}

/** You may call a friend, or anyone who shares a conversation with you —
 *  never a stranger, and never someone who blocked you. */
export async function canCall(fromId, toId) {
  const a = String(fromId), b = String(toId);
  if (!/^\d{1,19}$/.test(a) || !/^\d{1,19}$/.test(b) || a === b) return false;
  const blocked = await one(
    `SELECT 1 FROM friendships WHERE requester_id=$1 AND addressee_id=$2 AND state='blocked'`, [b, a]);
  if (blocked) return false;
  const friend = await one(
    `SELECT 1 FROM friendships
      WHERE state='accepted'
        AND ((requester_id=$1 AND addressee_id=$2) OR (requester_id=$2 AND addressee_id=$1))`, [a, b]);
  if (friend) return true;
  const shared = await one(
    `SELECT 1 FROM room_members x JOIN room_members y ON x.room_id = y.room_id
      WHERE x.user_id=$1 AND y.user_id=$2 LIMIT 1`, [a, b]);
  return !!shared;
}

/** What the ringing screen shows, and what a missed-call push looks like. */
export async function callerCard(userId) {
  const u = await one(
    'SELECT id, username, display_name, avatar_key, status FROM users WHERE id=$1 AND deleted_at IS NULL',
    [String(userId)]);
  if (!u) return null;
  return {
    id: String(u.id),
    username: u.username,
    displayName: u.display_name || u.username,
    avatar: u.avatar_key ? `/api/files/${u.avatar_key}` : null,
    status: u.status || 'online',
  };
}
