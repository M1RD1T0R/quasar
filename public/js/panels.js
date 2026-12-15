import {
  S, $, el, api, toast, store, shortTime, fullTime, relTime, avatarNode, paintAvatar,
  contextMenu, memberById,
  ownerTag, staffTag, boostTag,
} from './core.js?v=3.5.14';
import { actions } from './actions.js?v=3.5.14';
import { messageNode, renderStream } from './messages.js?v=3.5.14';
import { profileDialog, roomSettingsDialog, newDmDialog, newRoomDialog, joinRoomDialog, inviteDialog } from './modals.js?v=3.5.14';

/* ── chat list + rail ────────────────────────────────────────────────── */

function dmDisplay(room) {
  const others = (room.members || []).filter(m => String(m.id) !== String(S.user.id));
  if (others.length === 1) {
    return { name: others[0].displayName, entity: others[0], presence: others[0].presence };
  }
  return {
    name: room.name || others.map(o => o.displayName).join(', ') || 'Group message',
    entity: { emoji: '👥', color: '#8b5cf6' },
    presence: others.some(o => o.presence !== 'offline') ? 'online' : null,
  };
}

function chatItem(room) {
  const isDm = room.kind === 'dm';
  const info = isDm ? dmDisplay(room) : { name: room.name, entity: { emoji: room.icon || '🌌', color: '#8b5cf6' }, presence: null };
  const active = S.code === room.code && S.view === 'chat';
  const btn = el('button', {
    class: 'chat-item' + (active ? ' active' : '') + (room.muted ? ' muted' : ''),
    dataset: { code: room.code },
    onclick: () => actions.openRoom(room.code),
  });
  btn.append(avatarNode(info.entity, 'ci-avatar' + (isDm ? '' : ' square'), info.presence));

  const main = el('div', { class: 'ci-main' },
    el('div', { class: 'ci-top' },
      el('span', { class: 'ci-name chat-item-name' },
        info.name,
        room.official ? el('span', { class: 'official-tag small', text: 'OFFICIAL' }) : null),
      el('span', { class: 'ci-time', text: room.lastMessage ? shortTime(room.lastMessage.ts) : '' })));
  const preview = room.lastMessage
    ? (room.lastMessage.by ? `${room.lastMessage.by}: ` : '') + room.lastMessage.body
    : (isDm ? 'Say hello' : 'No messages yet');
  main.append(el('div', { class: 'ci-preview', text: preview }));
  btn.append(main);

  const badges = el('div', { class: 'ci-badges' });
  if (room.mentions > 0) badges.append(el('span', { class: 'chat-badge mention', text: String(room.mentions) }));
  else if (room.unread > 0 && !active) badges.append(el('span', { class: 'chat-badge', text: room.unread > 99 ? '99+' : String(room.unread) }));
  if (badges.children.length) btn.append(badges);

  btn.addEventListener('contextmenu', e => {
    e.preventDefault();
    contextMenu(e.clientX, e.clientY, [
      { label: 'Open', action: () => actions.openRoom(room.code) },
      { label: room.muted ? 'Unmute' : 'Mute notifications', action: async () => {
        try {
          await api(`/api/rooms/${room.code}/notify`, { method: 'POST', body: { level: room.muted ? 'all' : 'none' } });
          await actions.refreshRooms();
        } catch (err) { toast(err.message, 'err'); }
      } },
      { label: 'Mark as read', action: async () => {
        try {
          await api(`/api/rooms/${room.code}/read`, { method: 'POST', body: { seq: room.seq } });
          await actions.refreshRooms();
        } catch (err) { toast(err.message, 'err'); }
      } },
      ...(isDm ? [] : [{ label: 'Invite people', action: () => inviteDialog(room.code, room.name) }]),
      { sep: true },
      { label: 'Copy room code', action: async () => {
        try { await navigator.clipboard.writeText(room.code); toast('Copied', 'ok'); } catch { /* ignore */ }
      } },
      { sep: true },
      { label: isDm ? 'Leave conversation' : 'Leave group', danger: true, action: async () => {
        if (!confirm(`Leave ${info.name}?`)) return;
        try {
          await api(`/api/rooms/${room.code}/leave`, { method: 'POST' });
          if (S.code === room.code) { S.code = null; window.dispatchEvent(new CustomEvent('quasar:showempty')); }
          await actions.refreshRooms();
        } catch (err) { toast(err.message, 'err'); }
      } },
    ]);
  });
  return btn;
}

export function renderChatList() {
  const dms = S.rooms.filter(r => r.kind === 'dm');
  const groups = S.rooms.filter(r => r.kind === 'group');
  const dmList = $('#dmList'), groupList = $('#groupList');
  dmList.textContent = ''; groupList.textContent = '';
  for (const r of dms) dmList.append(chatItem(r));
  for (const r of groups) groupList.append(chatItem(r));
  $('#sidebarEmpty').classList.toggle('hidden', S.rooms.length > 0);

  // Rail shows groups as quick icons.
  const rail = $('#railRooms');
  rail.textContent = '';
  for (const r of groups.slice(0, 12)) {
    const btn = el('button', {
      class: 'rail-room' + (S.code === r.code ? ' active' : ''),
      title: r.name, 'aria-label': r.name,
      onclick: () => actions.openRoom(r.code),
    }, r.icon || '🌌');
    if (r.mentions > 0) btn.append(el('span', { class: 'rail-badge', text: String(r.mentions) }));
    else if (r.unread > 0) btn.append(el('span', { class: 'dot' + (r.unread > 3 ? ' big' : '') }));
    rail.append(btn);
  }

  const pending = S.friends.incoming.length;
  $('#friendsBadge').classList.toggle('hidden', pending === 0);
  $('#friendsBadge').textContent = String(pending);
  $('#sideFriendsCount').classList.toggle('hidden', pending === 0);
  $('#sideFriendsCount').textContent = String(pending);
  $('#pendingCount').classList.toggle('hidden', pending === 0);
  $('#pendingCount').textContent = String(pending);

  const totalUnread = S.rooms.reduce((n, r) => n + (r.mentions || 0), 0);
  const anyUnread = S.rooms.reduce((n, r) => n + (r.unread || 0), 0);
  document.title = totalUnread ? `(${totalUnread}) QUASAR` : anyUnread ? '• QUASAR' : 'QUASAR';

  // The home screen shows the same data, so keep it in step.
  if (S.view === 'empty') renderHome();
}

/* ── Messages home (the list you see before opening a chat) ──────────── */

/** One conversation row: avatar, name, last message, time, unread pill. */
function homeRow(room) {
  const isDm = room.kind === 'dm';
  const info = isDm ? dmDisplay(room)
    : { name: room.name, entity: { emoji: room.icon || '🌌', color: '#8b5cf6' }, presence: null };
  const person = isDm ? info.entity : null;
  const row = el('button', {
    class: 'home-row' + (room.muted ? ' muted' : ''),
    dataset: { code: room.code },
    onclick: () => actions.openRoom(room.code),
  });
  row.append(avatarNode(info.entity, 'ci-avatar hr-avatar' + (isDm ? '' : ' square'), info.presence));
  const nameLine = el('div', { class: 'hr-name' }, el('span', { class: 'hr-name-text', text: info.name }));
  if (person && person.isOwner) nameLine.append(ownerTag({ small: true }));
  else if (person && person.isStaff) nameLine.append(staffTag({ small: true }));
  if (person && (person.boost ?? person.nitro)) nameLine.append(boostTag({ small: true }));
  if (!isDm) nameLine.append(el('span', { class: 'hr-kind', text: 'group' }));
  const preview = room.lastMessage
    ? (room.lastMessage.by ? `${room.lastMessage.by}: ` : '') + room.lastMessage.body
    : (isDm ? 'Say hello' : 'No messages yet');
  row.append(el('div', { class: 'hr-main' }, nameLine,
    el('div', { class: 'hr-preview', text: preview })));
  const right = el('div', { class: 'hr-right' });
  if (room.lastMessage) right.append(el('span', { class: 'hr-time', text: shortTime(room.lastMessage.ts) }));
  if (room.mentions > 0) right.append(el('span', { class: 'chat-badge mention', text: String(room.mentions) }));
  else if (room.unread > 0) right.append(el('span', { class: 'chat-badge', text: room.unread > 99 ? '99+' : String(room.unread) }));
  if (room.muted) right.append(el('span', { class: 'hr-muted', title: 'Muted', text: String.fromCodePoint(0x1F515) }));
  row.append(right);
  return row;
}

export function renderHome() {
  const wrap = $('#homeDynamic');
  if (!wrap || !S.user) return;
  wrap.textContent = '';

  const friends = S.friends?.friends || [];
  const incoming = S.friends?.incoming || [];
  const online = friends.filter(f => f.presence && f.presence !== 'offline');
  const rooms = [...S.rooms].sort((a, b) => (b.lastMessage?.ts || 0) - (a.lastMessage?.ts || 0));

  const welcome = $('#homeWelcome');
  if (welcome) welcome.classList.toggle('hidden', rooms.length > 0 || friends.length > 0 || incoming.length > 0);

  if (incoming.length) {
    wrap.append(el('button', {
      class: 'home-banner',
      onclick: () => { S.friendTab = 'pending'; window.dispatchEvent(new CustomEvent('quasar:showfriends')); },
    }, el('span', { class: 'hb-dot', text: String(incoming.length) }),
      el('span', { text: incoming.length === 1 ? '1 friend request waiting' : `${incoming.length} friend requests waiting` }),
      el('span', { class: 'hb-go', text: 'Review' })));
  }

  // Friends, right on the home screen. Tapping one opens the conversation.
  const strip = el('div', { class: 'home-friends' });
  const ordered = [...online, ...friends.filter(f => !online.includes(f))].slice(0, 14);
  for (const f of ordered) {
    const tile = el('button', {
      class: 'home-friend', title: `Message ${f.displayName}`,
      onclick: () => actions.startDm(f.username),
    }, avatarNode(f, 'ci-avatar hf-avatar', f.presence),
      el('span', { class: 'hf-name', text: f.displayName }));
    if (f.isOwner) tile.append(ownerTag({ small: true }));
    else if (f.isStaff) tile.append(staffTag({ small: true }));
    strip.append(tile);
  }
  strip.append(el('button', {
    class: 'home-friend home-friend-all',
    onclick: () => { S.friendTab = 'online'; window.dispatchEvent(new CustomEvent('quasar:showfriends')); },
  }, el('span', { class: 'hf-all-icon', text: String.fromCodePoint(0x1F465) }),
    el('span', { class: 'hf-name', text: 'All friends' })));

  wrap.append(el('div', { class: 'home-section' },
    el('span', { class: 'section-title', text: friends.length ? `Friends — ${online.length} online` : 'Friends' })),
    strip);

  if (!friends.length && !incoming.length) {
    wrap.append(el('p', { class: 'home-note', text: 'Nobody here yet. Tap "Add friend" and type their username — they need an account on this site.' }));
  }

  if (rooms.length) {
    wrap.append(el('div', { class: 'home-section' },
      el('span', { class: 'section-title', text: 'Conversations' }),
      el('button', { class: 'home-link', onclick: () => newDmDialog() }, 'New message')));
    const list = el('div', { class: 'home-list' });
    for (const r of rooms) list.append(homeRow(r));
    wrap.append(list);
  }
}

export function renderMeBar() {
  const u = S.user;
  if (!u) return;
  paintAvatar($('#meAvatar'), u, { presence: u.status === 'invisible' ? 'offline' : u.status });
  paintAvatar($('#railMe'), u);
  paintAvatar($('#mobileAccountAvatar'), u, { presence: u.status === 'invisible' ? 'offline' : u.status });
  $('#meName').textContent = u.displayName;
  $('#mobileAccountName').textContent = u.displayName;
  const meTag = $('#meOwnerTag');
  if (meTag) {
    meTag.textContent = '';
    if (u.isOwner) meTag.append(ownerTag({ small: true }));
    else if (u.isStaff) meTag.append(staffTag({ small: true }));
  }
  const label = { online: 'Online', idle: 'Idle', dnd: 'Do not disturb', invisible: 'Invisible' }[u.status] || 'Online';
  const statusText = u.statusText ? `${u.statusEmoji || ''} ${u.statusText}`.trim() : label;
  $('#meStatus').textContent = statusText;
  $('#mobileAccountStatus').textContent = statusText;
  const icon = { online: '🟢', idle: '🌙', dnd: '⛔', invisible: '⚫' }[u.status] || '🟢';
  $('#meStatusBtn').textContent = icon;
}

/* ── friends view ────────────────────────────────────────────────────── */

export function renderFriendsView() {
  const body = $('#friendsBody');
  body.textContent = '';
  const tab = S.friendTab;
  document.querySelectorAll('.ftab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));

  if (tab === 'add') {
    const input = el('input', { type: 'text', placeholder: 'You can add friends with their username.', spellcheck: 'false' });
    const msg = el('p', { class: 'form-msg' });
    const submit = async () => {
      const username = input.value.trim().replace(/^@/, '');
      if (!username) return;
      msg.className = 'form-msg';
      msg.textContent = 'Sending…';
      try {
        const res = await api('/api/friends/request', { method: 'POST', body: { username } });
        S.friends = await api('/api/friends');
        window.dispatchEvent(new CustomEvent('quasar:friends'));
        msg.className = 'form-msg ok';
        msg.textContent = res.state === 'friends' ? `You are now friends with ${username}.` : `Request sent to ${username}.`;
        input.value = '';
      } catch (err) { msg.className = 'form-msg err'; msg.textContent = err.message; }
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
    body.append(el('div', { class: 'add-friend-box' },
      el('h3', { text: 'Add friend' }),
      el('p', { text: 'Usernames are 3–20 characters, letters, numbers and underscores.' }),
      el('div', { class: 'inline-form' }, input, el('button', { class: 'btn-primary', onclick: submit }, 'Send request')),
      msg));
    return;
  }

  const search = el('input', { class: 'friend-search', type: 'text', placeholder: 'Search' });
  body.append(search);
  const list = el('div', {});
  body.append(list);

  const draw = () => {
    list.textContent = '';
    const q = search.value.trim().toLowerCase();
    const match = f => !q || f.username.includes(q) || f.displayName.toLowerCase().includes(q);

    if (tab === 'pending') {
      const inc = S.friends.incoming.filter(match);
      const out = S.friends.outgoing.filter(match);
      if (inc.length) {
        list.append(el('div', { class: 'section-label', text: `Incoming — ${inc.length}` }));
        for (const f of inc) list.append(friendRow(f, 'incoming'));
      }
      if (out.length) {
        list.append(el('div', { class: 'section-label', text: `Sent — ${out.length}` }));
        for (const f of out) list.append(friendRow(f, 'outgoing'));
      }
      if (!inc.length && !out.length) list.append(el('p', { class: 'empty-note', text: 'No pending requests.' }));
      return;
    }
    if (tab === 'blocked') {
      const blocked = S.friends.blocked.filter(match);
      if (!blocked.length) { list.append(el('p', { class: 'empty-note', text: 'You have not blocked anyone.' })); return; }
      for (const f of blocked) list.append(friendRow(f, 'blocked'));
      return;
    }
    let friends = S.friends.friends.filter(match);
    if (tab === 'online') friends = friends.filter(f => f.presence !== 'offline');
    list.append(el('div', { class: 'section-label', text: `${tab === 'online' ? 'Online' : 'All friends'} — ${friends.length}` }));
    if (!friends.length) {
      list.append(el('p', { class: 'empty-note',
        text: tab === 'online' ? 'None of your friends are online right now.' : 'No friends yet. Use “Add friend” to send a request.' }));
      return;
    }
    for (const f of friends) list.append(friendRow(f, 'friend'));
  };
  search.addEventListener('input', draw);
  draw();
}

function friendRow(f, kind) {
  const row = el('div', { class: 'friend-row' },
    avatarNode(f, 'ci-avatar', f.presence),
    el('div', { class: 'fr-main' },
      el('div', { class: 'fr-name' }, f.displayName, f.isOwner ? ownerTag({ small: true }) : (f.isStaff ? staffTag({ small: true }) : null)),
      el('div', { class: 'fr-sub', text: '@' + (f.usernameDisplay || f.username) + ' · ' + (
        kind === 'incoming' ? 'Wants to be your friend'
        : kind === 'outgoing' ? 'Request sent'
        : kind === 'blocked' ? 'Blocked'
        : f.statusText || (f.presence === 'offline' ? 'Offline' : f.presence === 'dnd' ? 'Do not disturb' : f.presence === 'idle' ? 'Idle' : 'Online')) })));
  const btns = el('div', { class: 'fr-actions' });
  const run = async (path, body = { userId: f.id }) => {
    try {
      await api(path, { method: 'POST', body });
      S.friends = await api('/api/friends');
      window.dispatchEvent(new CustomEvent('quasar:friends'));
    } catch (err) { toast(err.message, 'err'); }
  };
  if (kind === 'friend') {
    btns.append(el('button', { class: 'round-btn', title: 'Message', onclick: () => actions.startDm(f.username) }, '💬'));
    btns.append(el('button', { class: 'round-btn call', title: `Call ${f.displayName}`, onclick: () => actions.call(f) }, '📞'));
    btns.append(el('button', { class: 'round-btn danger', title: 'Remove friend', onclick: () => {
      if (confirm(`Remove ${f.displayName} from your friends?`)) run('/api/friends/remove');
    } }, '✕'));
  } else if (kind === 'incoming') {
    btns.append(el('button', { class: 'round-btn good', title: 'Accept', onclick: () => run('/api/friends/accept') }, '✓'));
    btns.append(el('button', { class: 'round-btn danger', title: 'Decline', onclick: () => run('/api/friends/decline') }, '✕'));
  } else if (kind === 'outgoing') {
    btns.append(el('button', { class: 'round-btn danger', title: 'Cancel request', onclick: () => run('/api/friends/remove') }, '✕'));
  } else if (kind === 'blocked') {
    btns.append(el('button', { class: 'round-btn', title: 'Unblock', onclick: () => run('/api/friends/unblock') }, '↺'));
  }
  row.append(btns);
  row.addEventListener('click', e => {
    if (e.target.closest('button')) return;
    profileDialog(f.username);
  });
  return row;
}

/* ── saved messages ──────────────────────────────────────────────────── */

export async function renderSavedView() {
  const body = $('#savedBody');
  body.textContent = '';
  body.append(el('p', { class: 'empty-note', text: 'Loading…' }));
  try {
    const res = await api('/api/bookmarks');
    body.textContent = '';
    if (!res.messages.length) {
      body.append(el('p', { class: 'empty-note', text: 'Nothing saved yet. Use ☆ on any message to keep it here.' }));
      return;
    }
    for (const m of res.messages) {
      const card = el('div', { class: 'result-card' },
        el('div', { class: 'rc-head' },
          el('span', { class: 'rc-room', text: m.roomName || m.roomCode }),
          el('span', { text: m.displayName }),
          el('span', { class: 'rc-time', text: shortTime(m.ts) })),
        el('div', { class: 'rc-body' }));
      const inner = card.querySelector('.rc-body');
      if (m.html) inner.innerHTML = m.html; else inner.textContent = m.body;
      card.append(el('button', {
        class: 'rc-jump',
        onclick: async () => { await actions.openRoom(m.roomCode); actions.jumpTo(m.id); },
      }, 'Jump to message →'));
      body.append(card);
    }
  } catch (err) {
    body.textContent = '';
    body.append(el('p', { class: 'modal-msg err', text: err.message }));
  }
}

/* ── right panel ─────────────────────────────────────────────────────── */

export function closeRightPanel() {
  S.rightPanel = null;
  S.thread = null;
  $('#rightPanel').classList.add('hidden');
  $('#btnMembers').classList.remove('active');
  $('#btnThreads').classList.remove('active');
  $('#btnPins').classList.remove('active');
}

export function renderMembersPanel() {
  S.rightPanel = 'members';
  const panel = $('#rightPanel'), body = $('#rpBody');
  panel.classList.remove('hidden');
  $('#rpTitle').textContent = `Members — ${S.members.length}`;
  $('#btnMembers').classList.add('active');
  $('#btnThreads').classList.remove('active');
  $('#btnPins').classList.remove('active');
  body.textContent = '';

  const online = S.members.filter(m => m.presence !== 'offline');
  const offline = S.members.filter(m => m.presence === 'offline');
  const group = (label, list) => {
    if (!list.length) return;
    body.append(el('div', { class: 'member-group', text: `${label} — ${list.length}` }));
    for (const m of list) {
      const row = el('button', { class: 'member-row' + (m.presence === 'offline' ? ' offline' : ''),
        onclick: () => profileDialog(m.username) },
        avatarNode(m, 'ci-avatar', m.presence),
        el('div', { class: 'mr-main' },
          el('div', { class: 'mr-name', style: `color:${m.color}`, text: m.displayName }),
          m.statusText ? el('div', { class: 'mr-sub', text: `${m.statusEmoji || ''} ${m.statusText}`.trim() })
            : (m.nickname ? el('div', { class: 'mr-sub', text: '@' + (m.usernameDisplay || m.username) }) : null)),
        m.isOwner ? ownerTag({ small: true })
          : m.isStaff ? staffTag({ small: true })
          : m.role === 'owner' ? el('span', { class: 'crown', title: 'Group owner', text: '👑' })
          : m.role === 'admin' ? el('span', { class: 'crown', title: 'Admin', text: '🛡' }) : null);
      row.addEventListener('contextmenu', e => {
        e.preventDefault();
        contextMenu(e.clientX, e.clientY, [
          { label: 'View profile', action: () => profileDialog(m.username) },
          ...(String(m.id) === String(S.user.id) ? [] : [
            { label: 'Send message', action: () => actions.startDm(m.username) },
            { label: 'Mention', action: () => {
              const input = $('#input');
              input.value += (input.value && !input.value.endsWith(' ') ? ' ' : '') + '@' + m.username + ' ';
              input.focus();
            } },
          ]),
        ]);
      });
      body.append(row);
    }
  };
  group('Online', online);
  group('Offline', offline);
}

export async function renderThreadsPanel() {
  S.rightPanel = 'threads';
  S.thread = null;
  const panel = $('#rightPanel'), body = $('#rpBody');
  panel.classList.remove('hidden');
  $('#rpTitle').textContent = 'Threads';
  $('#btnThreads').classList.add('active');
  $('#btnMembers').classList.remove('active');
  $('#btnPins').classList.remove('active');
  body.textContent = '';
  body.append(el('p', { class: 'empty-note', text: 'Loading…' }));
  try {
    const res = await api(`/api/rooms/${S.code}/threads`);
    body.textContent = '';
    body.append(el('button', {
      class: 'btn-ghost', style: 'width:100%;margin-bottom:10px',
      onclick: async () => {
        const name = prompt('Thread name:');
        if (!name) return;
        try {
          const t = await api(`/api/rooms/${S.code}/threads`, { method: 'POST', body: { name } });
          openThreadPanel(t.thread);
        } catch (err) { toast(err.message, 'err'); }
      },
    }, '+ New thread'));
    if (!res.threads.length) {
      body.append(el('p', { class: 'empty-note', text: 'No threads yet. Use 🧵 on a message to start one.' }));
      return;
    }
    for (const t of res.threads) {
      body.append(el('button', {
        class: 'thread-item' + (t.archived ? ' archived' : ''),
        onclick: () => openThreadPanel(t),
      },
        el('strong', { text: t.name }),
        el('span', { text: `${t.messageCount} message${t.messageCount === 1 ? '' : 's'} · ${relTime(t.lastMessageAt)}`
          + (t.archived ? ' · archived' : '') })));
    }
  } catch (err) { body.textContent = ''; body.append(el('p', { class: 'modal-msg err', text: err.message })); }
}

export async function openThreadPanel(thread) {
  S.rightPanel = 'thread';
  S.thread = thread;
  const panel = $('#rightPanel'), body = $('#rpBody');
  panel.classList.remove('hidden');
  $('#rpTitle').textContent = thread.name;
  $('#btnThreads').classList.add('active');
  $('#btnMembers').classList.remove('active');
  $('#btnPins').classList.remove('active');
  body.textContent = '';
  body.append(el('p', { class: 'empty-note', text: 'Loading…' }));
  try {
    const res = await api(`/api/threads/${thread.id}/state`);
    S.threadMessages = res.messages;
    for (const m of res.messages) if (m.kind === 'poll' && !S.polls[m.id]) S.polls[m.id] = { counts: {}, voters: {}, total: 0 };
    body.textContent = '';
    body.append(el('button', { class: 'btn-ghost', style: 'width:100%;margin-bottom:8px', onclick: renderThreadsPanel }, '← All threads'));
    if (res.root) {
      const rootBox = el('div', { class: 'thread-head-msg' });
      rootBox.append(el('strong', { text: res.root.displayName }), el('div', {}));
      const rb = rootBox.lastChild;
      if (res.root.html) rb.innerHTML = res.root.html; else rb.textContent = res.root.body || 'Attachment';
      body.append(rootBox);
    }
    const stream = el('div', { class: 'thread-stream' });
    renderStream(res.messages, stream);
    body.append(stream);
    if (thread.archived) {
      body.append(el('p', { class: 'empty-note', text: 'This thread is archived.' }));
    }

    const ta = el('textarea', { rows: '1', placeholder: thread.archived ? 'Thread archived' : 'Reply in thread…', disabled: thread.archived });
    const send = async () => {
      const text = ta.value.trim();
      if (!text) return;
      ta.value = '';
      try {
        const r = await api(`/api/threads/${thread.id}/messages`, { method: 'POST', body: { body: text } });
        S.threadMessages.push(r.message);
        renderStream(S.threadMessages, stream);
        body.scrollTop = body.scrollHeight;
      } catch (err) { toast(err.message, 'err'); ta.value = text; }
    };
    ta.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
    });
    const composer = el('div', { class: 'thread-composer' }, ta,
      el('button', { class: 'send-btn', onclick: send, 'aria-label': 'Send' }, '➤'));
    panel.append(composer);
    // Remove any previous thread composer before adding this one.
    const all = panel.querySelectorAll('.thread-composer');
    all.forEach((n, i) => { if (i < all.length - 1) n.remove(); });
    setTimeout(() => { body.scrollTop = body.scrollHeight; ta.focus(); }, 40);
  } catch (err) { body.textContent = ''; body.append(el('p', { class: 'modal-msg err', text: err.message })); }
}

export async function renderPinsPanel() {
  S.rightPanel = 'pins';
  S.thread = null;
  const panel = $('#rightPanel'), body = $('#rpBody');
  panel.classList.remove('hidden');
  $('#rpTitle').textContent = 'Pinned messages';
  $('#btnPins').classList.add('active');
  $('#btnMembers').classList.remove('active');
  $('#btnThreads').classList.remove('active');
  body.textContent = '';
  body.append(el('p', { class: 'empty-note', text: 'Loading…' }));
  try {
    const res = await api(`/api/rooms/${S.code}/pins`);
    body.textContent = '';
    if (!res.messages.length) {
      body.append(el('p', { class: 'empty-note', text: 'Nothing pinned. Use 📌 on a message.' }));
      return;
    }
    for (const m of res.messages) {
      const card = el('div', { class: 'pin-card' },
        el('div', { class: 'rc-head' },
          el('span', { style: `color:${m.color};font-weight:600`, text: m.displayName }),
          el('span', { class: 'rc-time', text: shortTime(m.ts) })),
        el('div', { class: 'rc-body' }));
      const inner = card.querySelector('.rc-body');
      if (m.html) inner.innerHTML = m.html; else inner.textContent = m.body || 'Attachment';
      card.append(el('button', { class: 'rc-jump', onclick: () => actions.jumpTo(m.id) }, 'Jump →'));
      body.append(card);
    }
  } catch (err) { body.textContent = ''; body.append(el('p', { class: 'modal-msg err', text: err.message })); }
}

export async function renderSearchPanel(prefill = '') {
  S.rightPanel = 'search';
  S.thread = null;
  const panel = $('#rightPanel'), body = $('#rpBody');
  panel.classList.remove('hidden');
  $('#rpTitle').textContent = 'Search';
  $('#btnMembers').classList.remove('active');
  $('#btnThreads').classList.remove('active');
  $('#btnPins').classList.remove('active');
  body.textContent = '';

  const input = el('input', { type: 'text', placeholder: 'Search messages…', value: prefill });
  const results = el('div', {});
  body.append(el('div', { class: 'search-box' }, input),
    el('div', { class: 'search-hint', html: 'Filters: <code>from:name</code> <code>in:room</code> <code>has:image</code> <code>is:pinned</code>' }),
    results);

  let timer = null;
  const run = async () => {
    const q = input.value.trim();
    results.textContent = '';
    if (!q) return;
    results.append(el('p', { class: 'empty-note', text: 'Searching…' }));
    try {
      const res = await api('/api/search?q=' + encodeURIComponent(q));
      results.textContent = '';
      if (!res.results.length) { results.append(el('p', { class: 'empty-note', text: 'No matches.' })); return; }
      results.append(el('div', { class: 'section-label', text: `${res.total} result${res.total === 1 ? '' : 's'}` }));
      for (const m of res.results) {
        const card = el('div', { class: 'result-card' },
          el('div', { class: 'rc-head' },
            el('span', { class: 'rc-room', text: m.roomName }),
            el('span', { text: m.displayName }),
            el('span', { class: 'rc-time', text: shortTime(m.ts) })),
          el('div', { class: 'rc-body' }));
        const inner = card.querySelector('.rc-body');
        if (m.html) inner.innerHTML = m.html; else inner.textContent = m.body;
        card.append(el('button', {
          class: 'rc-jump',
          onclick: async () => {
            if (S.code !== m.roomCode) await actions.openRoom(m.roomCode);
            actions.jumpTo(m.id);
          },
        }, 'Jump to message →'));
        results.append(card);
      }
    } catch (err) { results.textContent = ''; results.append(el('p', { class: 'modal-msg err', text: err.message })); }
  };
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 320); });
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { clearTimeout(timer); run(); } });
  setTimeout(() => input.focus(), 40);
  if (prefill) run();
}
