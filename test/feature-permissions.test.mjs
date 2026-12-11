import assert from 'node:assert/strict';
import { can } from '../lib/permissions.mjs';

const official = { code: 'void-comet-33', kind: 'group', name: 'announcements' };
const announcements = { code: 'void-comet-33-announcements', parent_code: 'void-comet-33', kind: 'group', name: 'announcements', channel_type: 'text' };
const member = { role: 'member' };

assert.equal(can(official, member, 'send', {}), false, 'the official group root is not a chat channel');
assert.equal(can(announcements, member, 'send', {}), false, 'ordinary members can read #announcements but not post');
assert.equal(can(announcements, member, 'react', {}), false, 'ordinary members cannot react in #announcements');
assert.equal(can(announcements, member, 'thread', {}), false, 'ordinary members cannot create threads in #announcements');
assert.equal(can(announcements, member, 'pin', {}), false, 'ordinary members cannot pin in #announcements');
assert.equal(can({ ...official, code: 'void-comet-33-chat', parent_code: 'void-comet-33', name: 'chat', channel_type: 'text' }, member, 'send', {}), true, 'ordinary members can post in #chat');
assert.equal(can(announcements, { role: 'admin' }, 'send', {}), true, 'admins can publish announcements');
assert.equal(can(announcements, member, 'send', { is_staff: true }), true, 'staff can publish announcements');
assert.equal(can(announcements, member, 'send', { is_owner: true }), true, 'the app owner can publish announcements');
assert.equal(can({ kind: 'dm' }, member, 'send', {}), true, 'DM members can send voice messages');
assert.equal(can({ kind: 'dm' }, member, 'react', {}), true, 'DM members can react');

console.log('Feature permission checks passed.');
