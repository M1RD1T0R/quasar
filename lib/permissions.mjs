/* ── Roles & permissions ────────────────────────────────────────────────────
 * Groups have three roles. DMs ignore all of this — both people are equal.
 *   owner  — everything, incl. deleting the group and transferring ownership
 *   admin  — manage settings, members, messages, emoji, invites
 *   member — chat, react, pin, create threads
 * --------------------------------------------------------------------- */

export const ROLES = ['member', 'admin', 'owner'];
const RANK = { member: 0, admin: 1, owner: 2 };

export const rank = role => RANK[role] ?? 0;

export const OFFICIAL_GROUP_CODE = 'void-comet-33';
export const isOfficialRoom = room =>
  room?.code === OFFICIAL_GROUP_CODE || room?.parent_code === OFFICIAL_GROUP_CODE;
export const isOfficialParent = room => room?.code === OFFICIAL_GROUP_CODE;
export const isOfficialVoiceRoom = room =>
  isOfficialRoom(room) && room?.channel_type === 'voice';
export const isOfficialAnnouncements = room =>
  isOfficialRoom(room) && String(room?.name || '').toLowerCase() === 'announcements';

function privileged(room, member, user) {
  return !!user?.is_owner || !!user?.is_staff || member?.role === 'owner';
}

export function isTimedOut(member) {
  if (!member?.muted_until) return false;
  return new Date(member.muted_until).getTime() > Date.now();
}

/**
 * @param {object} room         row from rooms
 * @param {object|null} member  row from room_members
 * @param {string} action
 */
export function can(room, member, action, user = {}) {
  if (!member) return false;
  if (room.kind === 'dm') {
    return ['pin', 'thread', 'react', 'send', 'invite', 'createPoll'].includes(action);
  }
  const r = rank(member.role);
  if (isOfficialRoom(room)) {
    const trusted = privileged(room, member, user) || r >= RANK.admin;
    if (action === 'createChannels') return privileged(room, member, user);
    if (isOfficialAnnouncements(room) && !trusted) return false;
    if (action === 'createPoll') return trusted;
    if (action === 'send') {
      if (isOfficialVoiceRoom(room) || isOfficialParent(room)) return false;
      // #announcements is read-only for ordinary members; admins/owner/staff
      // can publish there, while #chat remains open to every member.
      return !isTimedOut(member) && (trusted || String(room.name || '').toLowerCase() === 'chat');
    }
    if (action === 'thread' && isOfficialVoiceRoom(room)) return false;
  }
  switch (action) {
    case 'send':
    case 'react':
    case 'thread':
    case 'createPoll':
      return !isTimedOut(member);
    case 'pin':
    case 'invite':
      return !isTimedOut(member);
    case 'manageMessages':   // delete/pin anyone's message
    case 'manageRoom':       // name, topic, icon, slowmode
    case 'manageEmoji':
    case 'kick':
    case 'timeout':
    case 'manageInvites':
    case 'viewAudit':
    case 'ban':
    case 'manageRoles':
      return r >= RANK.admin;
    case 'deleteRoom':
    case 'transferOwnership':
      return r >= RANK.owner;
    default:
      return false;
  }
}

/** May `actor` act on `target`? Nobody outranks the owner, or themselves. */
export function outranks(actor, target) {
  if (!actor || !target) return false;
  if (String(actor.user_id) === String(target.user_id)) return false;
  return rank(actor.role) > rank(target.role);
}

export const roleLabel = role => ({ owner: 'Owner', admin: 'Admin', member: 'Member' }[role] || 'Member');

/** What the client is allowed to do in this room — drives which UI shows. */
export function permissionsFor(room, member, user = {}) {
  const list = ['send', 'react', 'thread', 'pin', 'invite', 'manageMessages', 'manageRoom',
    'manageEmoji', 'kick', 'timeout', 'ban', 'manageRoles', 'manageInvites',
    'viewAudit', 'deleteRoom', 'transferOwnership', 'createChannels', 'createPoll'];
  const out = {};
  for (const action of list) out[action] = can(room, member, action, user);
  return out;
}
