import {
  S, $, el, api, toast, store, esc, fullTime, relTime, fileSize, avatarNode, paintAvatar,
  PALETTE, applyPrefs, savePrefs, contextMenu,
  ownerTag, staffTag, boostTag, boostEmblem, bannerStyle, uploadBlob, refreshEmoji, NITRO, mb, prepareImage, probeImage,
  enablePush, disablePush, pushSupported,
} from './core.js?v=3.5.17';
import { actions } from './actions.js?v=3.5.17';
import { ALL, openEmojiPicker } from './emoji.js?v=3.5.17';

/* ── generic modal ───────────────────────────────────────────────────── */

export function modal({ title, subtitle = '', body, footer = null, wide = false, onClose = null }) {
  closeModal();
  const box = el('div', { class: 'modal' + (wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true' });
  const head = el('div', { class: 'modal-head' },
    el('div', {}, el('h3', { text: title }), subtitle ? el('p', { text: subtitle }) : null),
    el('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: closeModal }, '✕'));
  box.append(head, el('div', { class: 'modal-body' }, body));
  if (footer) box.append(el('div', { class: 'modal-foot' }, footer));
  const back = el('div', { class: 'modal-back' }, box);
  back.addEventListener('mousedown', e => { if (e.target === back) closeModal(); });
  $('#modalRoot').append(back);
  modal._onClose = onClose;
  setTimeout(() => box.querySelector('input, textarea, button')?.focus(), 40);
  return { box, close: closeModal };
}

export function closeModal() {
  const root = $('#modalRoot');
  if (root.firstChild && modal._onClose) { try { modal._onClose(); } catch { /* ignore */ } }
  modal._onClose = null;
  root.textContent = '';
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('#modalRoot').firstChild) closeModal();
});

const field = (label, input, hint = '') =>
  el('label', { class: 'field' },
    el('span', { class: 'field-label', text: label }), input,
    hint ? el('span', { class: 'field-hint', text: hint }) : null);

const msgLine = () => el('p', { class: 'modal-msg' });

/* ── create / join ───────────────────────────────────────────────────── */

export function newRoomDialog() {
  const name = el('input', { type: 'text', placeholder: 'e.g. Friday Plans', maxlength: '40' });
  const topic = el('input', { type: 'text', placeholder: 'What is this group about?', maxlength: '200' });
  const iconBtn = el('button', { class: 'emoji-pick', type: 'button', 'data-emoji-anchor': '1', text: '🌌' });
  let icon = '🌌';
  iconBtn.addEventListener('click', () => openEmojiPicker(iconBtn, c => { icon = c; iconBtn.textContent = c; }));
  const msg = msgLine();
  const submit = async () => {
    msg.textContent = '';
    try {
      const res = await api('/api/rooms', { method: 'POST', body: { name: name.value.trim(), topic: topic.value.trim(), icon } });
      closeModal();
      await actions.refreshRooms();
      await actions.openRoom(res.code);
      inviteDialog(res.code, res.name, true);
    } catch (err) { msg.className = 'modal-msg err'; msg.textContent = err.message; }
  };
  name.addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
  modal({
    title: 'Create a group', subtitle: 'Groups have members, roles and invite links.',
    body: el('div', {}, field('Group name', name), field('Topic', topic, 'Shown under the group name.'),
      field('Icon', iconBtn), msg),
    footer: [el('button', { class: 'btn-ghost', onclick: closeModal }, 'Cancel'),
      el('button', { class: 'btn-primary', onclick: submit }, 'Create group')],
  });
}

export function joinRoomDialog() {
  const code = el('input', { type: 'text', placeholder: 'e.g. nebula-orion-42 or an invite code', spellcheck: 'false' });
  const msg = msgLine();
  const submit = async () => {
    try {
      const res = await api('/api/rooms/join', { method: 'POST', body: { code: code.value.trim() } });
      closeModal();
      await actions.refreshRooms();
      actions.openRoom(res.code);
    } catch (err) { msg.className = 'modal-msg err'; msg.textContent = err.message; }
  };
  code.addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
  modal({
    title: 'Join a group', subtitle: 'Paste the room code or an invite link code.',
    body: el('div', {}, field('Room or invite code', code), msg),
    footer: [el('button', { class: 'btn-ghost', onclick: closeModal }, 'Cancel'),
      el('button', { class: 'btn-primary', onclick: submit }, 'Join')],
  });
}

export function channelDialog(parentCode, onCreated) {
  const name = el('input', { type: 'text', placeholder: 'announcements', maxlength: '40' });
  const type = el('select', {},
    el('option', { value: 'text' }, 'Text channel'),
    el('option', { value: 'voice' }, 'Voice channel'));
  const msg = msgLine();
  const submit = async () => {
    const clean = name.value.trim();
    if (!clean) {
      msg.className = 'modal-msg err';
      msg.textContent = 'Give the channel a name.';
      return;
    }
    try {
      const res = await api(`/api/rooms/${encodeURIComponent(parentCode)}/channels`, {
        method: 'POST',
        body: { name: clean, type: type.value },
      });
      closeModal();
      if (onCreated) await onCreated(res);
    } catch (err) {
      msg.className = 'modal-msg err';
      msg.textContent = err.message;
    }
  };
  name.addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
  modal({
    title: 'Add a channel',
    subtitle: 'Only the Group Owner, Staff, or the App Owner can add official-group channels.',
    body: el('div', {},
      field('Channel name', name),
      field('Channel type', type, 'Voice channels are silent drop-in rooms — joining never rings anyone.'),
      msg),
    footer: [
      el('button', { class: 'btn-ghost', onclick: closeModal }, 'Cancel'),
      el('button', { class: 'btn-primary', onclick: submit }, 'Create channel'),
    ],
  });
}

export function newDmDialog() {
  const input = el('input', { type: 'text', placeholder: 'username', spellcheck: 'false' });
  const msg = msgLine();
  const list = el('div', {});
  const friends = S.friends.friends || [];
  if (friends.length) {
    list.append(el('div', { class: 'section-label', text: 'Your friends' }));
    for (const f of friends.slice(0, 12)) {
      list.append(el('button', {
        class: 'friend-row', style: 'width:100%',
        onclick: async () => { closeModal(); await actions.startDm(f.username); },
      },
        avatarNode(f, 'ci-avatar', f.presence),
        el('div', { class: 'fr-main' },
          el('div', { class: 'fr-name', text: f.displayName }),
          el('div', { class: 'fr-sub', text: '@' + (f.usernameDisplay || f.username) }))));
    }
  }
  const submit = async () => {
    const username = input.value.trim().replace(/^@/, '');
    if (!username) return;
    try { closeModal(); await actions.startDm(username); }
    catch (err) { toast(err.message, 'err'); }
  };
  input.addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
  modal({
    title: 'New message', subtitle: 'Start a private conversation. Add several names with commas for a group message.',
    body: el('div', {},
      field('Username', input, 'Separate several usernames with commas.'), msg, list),
    footer: [el('button', { class: 'btn-ghost', onclick: closeModal }, 'Cancel'),
      el('button', { class: 'btn-primary', onclick: submit }, 'Start chat')],
  });
}

/* ── invites ─────────────────────────────────────────────────────────── */

export async function inviteDialog(code, name, justCreated = false) {
  const body = el('div', {});
  const msg = msgLine();
  const linkBox = el('div', {});
  const maxUses = el('select', {},
    el('option', { value: '' }, 'No limit'),
    ...[1, 5, 10, 25, 100].map(n => el('option', { value: String(n) }, `${n} use${n > 1 ? 's' : ''}`)));
  const expiry = el('select', {},
    el('option', { value: '' }, 'Never expires'),
    el('option', { value: '1' }, '1 hour'),
    el('option', { value: '24' }, '1 day'),
    el('option', { value: '168' }, '7 days'),
    el('option', { value: '720' }, '30 days'));

  const render = (inviteCode, meta) => {
    const url = `${location.origin}/#/r/${inviteCode}`;
    linkBox.textContent = '';
    linkBox.append(
      field('Invite link', el('input', { type: 'text', value: url, readonly: true, onclick: e => e.target.select() })),
      el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' },
        el('button', {
          class: 'btn-primary',
          onclick: async () => {
            try { await navigator.clipboard.writeText(url); toast('Invite link copied', 'ok'); }
            catch { toast('Copy failed — select the text manually', 'err'); }
          },
        }, 'Copy link'),
        el('button', {
          class: 'btn-ghost',
          onclick: async () => {
            try { await navigator.clipboard.writeText(inviteCode); toast('Code copied', 'ok'); }
            catch { toast('Copy failed', 'err'); }
          },
        }, 'Copy code')),
      el('p', { class: 'field-hint', text: meta || 'Anyone with this link can join the group.' }));
  };

  const create = async () => {
    try {
      const res = await api(`/api/rooms/${code}/invites`, {
        method: 'POST',
        body: { maxUses: maxUses.value || null, expiresHours: expiry.value || null },
      });
      const bits = [];
      if (res.maxUses) bits.push(`${res.maxUses} use${res.maxUses > 1 ? 's' : ''}`);
      if (res.expiresAt) bits.push('expires ' + fullTime(res.expiresAt));
      render(res.code, bits.length ? bits.join(' · ') : '');
    } catch (err) { msg.className = 'modal-msg err'; msg.textContent = err.message; }
  };

  body.append(
    el('p', { style: 'color:var(--text-dim);font-size:.88em;margin:0 0 14px',
      text: `Room code: ${code}` }),
    linkBox,
    el('div', { style: 'display:flex;gap:10px;margin-top:6px' },
      el('div', { style: 'flex:1' }, field('Max uses', maxUses)),
      el('div', { style: 'flex:1' }, field('Expires', expiry))),
    el('button', { class: 'btn-ghost', onclick: create }, 'Generate new invite link'),
    msg);

  modal({
    title: justCreated ? 'Group created — invite your friends' : `Invite to ${name}`,
    subtitle: 'Share a link so friends can join. They keep their own account and history.',
    body, footer: [el('button', { class: 'btn-primary', onclick: closeModal }, 'Done')],
  });
  await create();
}

/* ── poll composer ───────────────────────────────────────────────────── */

export function pollDialog(onCreate) {
  const q = el('input', { type: 'text', placeholder: 'Ask a question…', maxlength: '200' });
  const opts = el('div', {});
  const inputs = [];
  const addOption = (value = '') => {
    const inp = el('input', { type: 'text', placeholder: `Option ${inputs.length + 1}`, maxlength: '80', value });
    inputs.push(inp);
    opts.append(el('div', { class: 'field', style: 'margin-bottom:8px' }, inp));
  };
  addOption(); addOption();
  const multi = el('button', { class: 'toggle', type: 'button', 'aria-label': 'Allow multiple answers' });
  multi.addEventListener('click', () => multi.classList.toggle('on'));
  const duration = el('select', {},
    el('option', { value: '' }, 'No end time'),
    el('option', { value: '1' }, '1 hour'),
    el('option', { value: '24' }, '1 day'),
    el('option', { value: '168' }, '1 week'));
  const msg = msgLine();
  const submit = () => {
    const options = inputs.map(i => i.value.trim()).filter(Boolean);
    if (!q.value.trim()) { msg.className = 'modal-msg err'; msg.textContent = 'Ask a question first.'; return; }
    if (options.length < 2) { msg.className = 'modal-msg err'; msg.textContent = 'Give at least two options.'; return; }
    closeModal();
    onCreate({ question: q.value.trim(), options, multiple: multi.classList.contains('on'), durationHours: duration.value || null });
  };
  modal({
    title: 'Create a poll',
    body: el('div', {}, field('Question', q), opts,
      el('button', { class: 'btn-ghost', onclick: () => { if (inputs.length < 10) addOption(); } }, '+ Add option'),
      el('div', { class: 'setting-row' },
        el('div', { class: 'sr-text' }, el('strong', { text: 'Allow multiple answers' }),
          el('span', { text: 'People can pick more than one option.' })), multi),
      field('Ends', duration), msg),
    footer: [el('button', { class: 'btn-ghost', onclick: closeModal }, 'Cancel'),
      el('button', { class: 'btn-primary', onclick: submit }, 'Post poll')],
  });
}

/* ── status ──────────────────────────────────────────────────────────── */

export function statusDialog() {
  const options = [
    ['online', 'Online', '🟢'], ['idle', 'Idle', '🌙'],
    ['dnd', 'Do not disturb', '⛔'], ['invisible', 'Invisible', '⚫'],
  ];
  const text = el('input', { type: 'text', placeholder: 'What are you up to?', maxlength: '80', value: S.user.statusText || '' });
  const emojiBtn = el('button', { class: 'emoji-pick', type: 'button', 'data-emoji-anchor': '1', text: S.user.statusEmoji || '💬' });
  let statusEmoji = S.user.statusEmoji || '';
  emojiBtn.addEventListener('click', () => openEmojiPicker(emojiBtn, c => { statusEmoji = c; emojiBtn.textContent = c; }));
  const body = el('div', {});
  const save = async patch => {
    try {
      const res = await api('/api/me/profile', { method: 'POST', body: patch });
      S.user = { ...S.user, ...res.user };
      actions.refreshRooms();
      window.dispatchEvent(new CustomEvent('quasar:me'));
    } catch (err) { toast(err.message, 'err'); }
  };
  for (const [value, label, icon] of options) {
    body.append(el('button', {
      class: 'friend-row', style: 'width:100%',
      onclick: async () => { await save({ status: value }); closeModal(); },
    }, el('span', { style: 'font-size:18px', text: icon }),
      el('div', { class: 'fr-main' }, el('div', { class: 'fr-name', text: label }),
        el('div', { class: 'fr-sub', text: value === S.user.status ? 'Current' : '' }))));
  }
  body.append(el('div', { class: 'section-label', text: 'Custom status' }),
    el('div', { style: 'display:flex;gap:8px;align-items:center' }, emojiBtn, text),
    el('button', {
      class: 'btn-ghost', style: 'margin-top:10px',
      onclick: async () => { await save({ statusText: text.value, statusEmoji }); closeModal(); },
    }, 'Save status'),
    el('button', {
      class: 'link-btn', style: 'margin-left:10px',
      onclick: async () => { await save({ statusText: '', statusEmoji: '' }); closeModal(); },
    }, 'Clear'));
  modal({ title: 'Set your status', body });
}


/* ── owner & staff tools ─────────────────────────────────────────────── */

const BAN_PRESETS = [
  ['1 hour', 60], ['6 hours', 360], ['1 day', 1440],
  ['3 days', 4320], ['1 week', 10080], ['1 month', 43200], ['Forever', 0],
];

/** Ban dialog: pick a length (or type your own), a reason, and optional IP ban. */
export function banDialog(username, onDone = null) {
  let minutes = 60;
  const presetRow = el('div', { class: 'ban-presets' });
  const customWrap = el('div', { class: 'ban-custom' });
  const customNum = el('input', { type: 'number', min: '1', step: '1', value: '2', 'aria-label': 'Custom length' });
  const customUnit = el('select', { 'aria-label': 'Unit' },
    el('option', { value: '1' }, 'minutes'),
    el('option', { value: '60', selected: true }, 'hours'),
    el('option', { value: '1440' }, 'days'));
  const summary = el('p', { class: 'sp-note' });
  const reason = el('input', { type: 'text', maxlength: '300', placeholder: 'Reason (they will see this)' });
  const ipToggle = el('button', { class: 'toggle', role: 'switch', 'aria-label': 'Also ban their IP address' });
  ipToggle.addEventListener('click', () => ipToggle.classList.toggle('on'));
  const msg = msgLine();

  const paint = () => {
    summary.textContent = minutes > 0
      ? `Ban lasts ${minutes >= 1440 ? (minutes / 1440).toFixed(minutes % 1440 ? 1 : 0) + ' day(s)'
        : minutes >= 60 ? (minutes / 60).toFixed(minutes % 60 ? 1 : 0) + ' hour(s)' : minutes + ' minute(s)'}.`
      : 'Permanent ban. They cannot sign in until you lift it.';
  };
  for (const [label, mins] of BAN_PRESETS) {
    const b = el('button', {
      class: 'ban-preset' + (mins === minutes ? ' active' : ''),
      onclick: () => {
        minutes = mins;
        [...presetRow.children].forEach(c => c.classList.remove('active'));
        b.classList.add('active');
        customWrap.classList.add('hidden');
        paint();
      },
    }, label);
    presetRow.append(b);
  }
  const customBtn = el('button', {
    class: 'ban-preset',
    onclick: () => {
      [...presetRow.children].forEach(c => c.classList.remove('active'));
      customBtn.classList.add('active');
      customWrap.classList.remove('hidden');
      const apply = () => {
        minutes = Math.max(1, Math.floor(Number(customNum.value) || 1)) * Number(customUnit.value);
        paint();
      };
      customNum.oninput = apply; customUnit.onchange = apply;
      apply();
    },
  }, 'Custom…');
  presetRow.append(customBtn);
  customWrap.append(customNum, customUnit);
  customWrap.classList.add('hidden');
  paint();

  modal({
    title: `Ban @${username}`,
    subtitle: 'Site-wide: they cannot sign in, on any device.',
    body: el('div', {},
      el('div', { class: 'section-label', text: 'How long' }), presetRow, customWrap, summary,
      field('Reason', reason),
      el('div', { class: 'setting-row' },
        el('div', { class: 'sr-text' },
          el('strong', { text: 'Also ban their IP address' }),
          el('span', { text: 'Stops them making a new account from the same connection. Uses the IP from their last sign-in.' })),
        ipToggle),
      msg),
    footer: el('div', { style: 'display:flex;gap:8px' },
      el('button', { class: 'btn-ghost', onclick: () => closeModal() }, 'Cancel'),
      el('button', {
        class: 'btn-danger',
        onclick: async e => {
          e.currentTarget.disabled = true;
          try {
            const res = await api('/api/admin/ban', {
              method: 'POST',
              body: { username, minutes: minutes || null, reason: reason.value, ip: ipToggle.classList.contains('on') },
            });
            closeModal();
            toast(res.ipRequested && !res.ipFound
              ? 'Banned. No saved IP was found, so only the account is banned.'
              : 'Banned.', 'ok');
            if (onDone) onDone();
          } catch (err) {
            msg.className = 'modal-msg err'; msg.textContent = err.message;
            e.currentTarget.disabled = false;
          }
        },
      }, 'Ban')),
  });
}

/** The moderation buttons shown on somebody else's profile. */
async function moderationRow(u, refresh) {
  let powers;
  try { powers = await api('/api/admin/whoami'); } catch { return null; }
  if (!powers.moderator) return null;
  if (String(u.id) === String(S.user.id)) return null;

  const row = el('div', { class: 'mod-tools' });
  const msg = el('p', { class: 'modal-msg' });
  const run = async (path, payload, okText) => {
    try {
      await api(path, { method: 'POST', body: payload });
      msg.className = 'modal-msg ok'; msg.textContent = okText;
      toast(okText, 'ok');
      if (refresh) await refresh();
    } catch (err) { msg.className = 'modal-msg err'; msg.textContent = err.message; }
  };

  row.append(el('div', { class: 'section-label', text: powers.owner ? 'Owner tools' : 'Staff tools' }));
  const buttons = el('div', { class: 'mod-buttons' });

  if ((powers.canGiftBoost || powers.canGiftNitro) && !u.isOwner && !u.isStaff) {
    const hasBoost = u.boost ?? u.nitro;
    buttons.append(el('button', {
      class: hasBoost ? 'btn-ghost' : 'btn-primary',
      onclick: () => run('/api/admin/nitro', { username: u.username, on: !hasBoost },
        hasBoost ? 'BOOST taken back.' : 'BOOST gifted ✨'),
    }, hasBoost ? 'Remove BOOST' : '✨ Gift BOOST'));
  }
  if (powers.canManageStaff && !u.isOwner) {
    buttons.append(el('button', {
      class: 'btn-ghost',
      onclick: () => run('/api/admin/staff', { username: u.username, on: !u.isStaff },
        u.isStaff ? 'Staff role removed.' : 'Now staff 🛡'),
    }, u.isStaff ? 'Remove staff' : 'Make staff'));
  }
  if (powers.canBan && !u.isOwner && (!u.isStaff || powers.owner)) {
    buttons.append(el('button', {
      class: 'btn-danger',
      onclick: () => banDialog(u.username, refresh),
    }, 'Ban from site'));
    buttons.append(el('button', {
      class: 'btn-ghost',
      onclick: () => run('/api/admin/unban', { username: u.username }, 'Any ban lifted.'),
    }, 'Unban'));
  }
  if (powers.canDeleteUsers && (powers.owner || (!u.isOwner && !u.isStaff))) {
    buttons.append(el('button', {
      class: 'btn-danger',
      onclick: async () => {
        const confirmed = prompt(`Delete ${u.displayName}'s account? Type ${u.username} to confirm:`);
        if (confirmed !== u.username) return;
        try {
          await api(`/api/admin/users/${encodeURIComponent(u.username)}/delete`, {
            method: 'POST',
            body: { username: u.username, confirm: u.username },
          });
          toast('Account deleted.', 'ok');
          closeModal();
          if (refresh) await refresh();
          await actions.refreshRooms();
          window.dispatchEvent(new CustomEvent('quasar:friends'));
        } catch (err) {
          msg.className = 'modal-msg err';
          msg.textContent = err.message;
        }
      },
    }, 'Delete account'));
  }
  if (!buttons.children.length) return null;
  row.append(buttons, msg);
  return row;
}

/* ── user profile card ───────────────────────────────────────────────── */

export async function profileDialog(username) {
  let data;
  try { data = await api('/api/users/' + encodeURIComponent(username)); }
  catch (err) { toast(err.message, 'err'); return; }
  const u = data.user;
  const body = el('div', {});
  const card = el('div', { class: 'profile-card' },
    el('div', { class: 'profile-banner', style: bannerStyle(u) }),
    el('div', { class: 'profile-inner' },
      paintAvatar(el('div', { class: 'profile-avatar' }), u, { presence: u.presence }),
      el('div', { class: 'profile-name' }, u.displayName,
        u.isOwner ? ownerTag() : (u.isStaff ? staffTag() : null), (u.boost ?? u.nitro) ? boostTag() : null),
      u.isOwner ? el('div', { class: 'profile-owner-line', text: 'Runs this QUASAR site' })
        : (u.isStaff ? el('div', { class: 'profile-staff-line', text: 'Staff — helps run this site' }) : null),
      el('div', { class: 'profile-user', text: '@' + (u.usernameDisplay || u.username) + (u.pronouns ? ' · ' + u.pronouns : '') }),
      u.statusText ? el('div', { class: 'profile-user', text: (u.statusEmoji ? u.statusEmoji + ' ' : '') + u.statusText }) : null));

  if (u.bio) {
    card.querySelector('.profile-inner').append(
      el('div', { class: 'profile-section' }, el('h5', { text: 'About me' }), el('p', { text: u.bio })));
  }
  card.querySelector('.profile-inner').append(
    el('div', { class: 'profile-section' }, el('h5', { text: 'Member since' }),
      el('p', { text: new Date(u.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) })));
  if (data.mutualRooms?.length) {
    card.querySelector('.profile-inner').append(
      el('div', { class: 'profile-section' }, el('h5', { text: `Shared groups — ${data.mutualRooms.length}` }),
        el('p', { text: data.mutualRooms.map(r => r.name).join(', ') })));
  }
  body.append(card);

  const isMe = String(u.id) === String(S.user.id);
  const actionsRow = el('div', { class: 'profile-actions' });
  const act = async (path, payload = { username }) => {
    try {
      await api(path, { method: 'POST', body: payload });
      const fresh = await api('/api/friends');
      S.friends = fresh;
      window.dispatchEvent(new CustomEvent('quasar:friends'));
      closeModal();
      toast('Done', 'ok');
    } catch (err) { toast(err.message, 'err'); }
  };
  if (isMe) {
    actionsRow.append(el('button', { class: 'btn-primary', onclick: () => { closeModal(); settingsDialog('profile'); } }, 'Edit profile'));
  } else {
    actionsRow.append(el('button', {
      class: 'btn-primary',
      onclick: async () => { closeModal(); await actions.startDm(username); },
    }, 'Message'));
    if (data.relation === 'friends') {
      actionsRow.append(el('button', {
        class: 'btn-ghost',
        title: `Call ${u.displayName}`,
        onclick: () => { closeModal(); actions.call(u); },
      }, '📞 Call'));
    }
    if (data.relation === 'none') {
      actionsRow.append(el('button', { class: 'btn-ghost', onclick: () => act('/api/friends/request') }, 'Add friend'));
    } else if (data.relation === 'incoming') {
      actionsRow.append(el('button', { class: 'btn-ghost', onclick: () => act('/api/friends/accept') }, 'Accept request'));
    } else if (data.relation === 'outgoing') {
      actionsRow.append(el('button', { class: 'btn-ghost', onclick: () => act('/api/friends/remove') }, 'Cancel request'));
    } else if (data.relation === 'friends') {
      actionsRow.append(el('button', { class: 'btn-ghost', onclick: () => act('/api/friends/remove') }, 'Remove friend'));
    } else if (data.relation === 'blocked') {
      actionsRow.append(el('button', { class: 'btn-ghost', onclick: () => act('/api/friends/unblock') }, 'Unblock'));
    }
    if (data.relation !== 'blocked') {
      actionsRow.append(el('button', { class: 'btn-danger', onclick: () => act('/api/friends/block') }, 'Block'));
    }
    const member = S.members.find(m => m.username === username);
    if (member && S.code && S.room?.kind === 'group' && (S.permissions.kick || S.permissions.timeout)) {
      actionsRow.append(el('button', {
        class: 'btn-ghost',
        onclick: e => {
          const r = e.currentTarget.getBoundingClientRect();
          contextMenu(r.left, r.bottom + 4, [
            ...(S.permissions.timeout ? [
              { label: 'Timeout 5 minutes', action: () => timeout(username, 5) },
              { label: 'Timeout 1 hour', action: () => timeout(username, 60) },
              { label: 'Timeout 1 day', action: () => timeout(username, 1440) },
              { label: 'Remove timeout', action: () => timeout(username, 0) },
            ] : []),
            ...(S.permissions.kick ? [{ sep: true }, { label: 'Kick from group', danger: true, action: () => kick(username) }] : []),
            ...(S.permissions.ban ? [{ label: 'Ban from group', danger: true, action: () => ban(username) }] : []),
          ]);
        },
      }, 'Moderate'));
    }
  }
  body.append(actionsRow);

  // Owner/staff tools appear under the normal buttons, only for moderators.
  const reopen = async () => { closeModal(); await profileDialog(username); };
  const tools = await moderationRow(u, reopen);
  if (tools) body.append(tools);

  modal({ title: u.displayName, body });
}

async function timeout(username, minutes) {
  try {
    await api(`/api/rooms/${S.code}/members/timeout`, { method: 'POST', body: { username, minutes } });
    toast(minutes ? `${username} timed out` : 'Timeout removed', 'ok');
    closeModal(); actions.syncState();
  } catch (err) { toast(err.message, 'err'); }
}
async function kick(username) {
  if (!confirm(`Remove ${username} from this group?`)) return;
  try {
    await api(`/api/rooms/${S.code}/members/kick`, { method: 'POST', body: { username } });
    toast('Removed', 'ok'); closeModal(); actions.syncState(); actions.refreshRooms();
  } catch (err) { toast(err.message, 'err'); }
}
async function ban(username) {
  const reason = prompt(`Ban ${username} from this group. Reason (optional):`) ?? '';
  try {
    await api(`/api/rooms/${S.code}/members/ban`, { method: 'POST', body: { username, reason } });
    toast('Banned', 'ok'); closeModal(); actions.syncState(); actions.refreshRooms();
  } catch (err) { toast(err.message, 'err'); }
}

/* ── room settings ───────────────────────────────────────────────────── */

export async function roomSettingsDialog(tab = 'overview') {
  if (!S.room) return;
  const isGroup = S.room.kind === 'group';
  const tabs = [['overview', 'Overview']];
  if (isGroup) tabs.push(['members', 'Members']);
  if (S.permissions.manageEmoji && isGroup) tabs.push(['emoji', 'Emoji']);
  if (S.permissions.manageInvites && isGroup) tabs.push(['invites', 'Invites']);
  if (S.permissions.ban && isGroup) tabs.push(['bans', 'Bans']);
  if (S.permissions.viewAudit && isGroup) tabs.push(['audit', 'Audit log']);

  const nav = el('div', { class: 'settings-nav' });
  const pane = el('div', { class: 'settings-pane' });
  const renderTab = async key => {
    [...nav.children].forEach(c => c.classList?.toggle('active', c.dataset?.key === key));
    pane.textContent = '';
    pane.append(el('p', { class: 'sp-note', text: 'Loading…' }));
    try {
      if (key === 'overview') await overviewPane(pane, isGroup);
      else if (key === 'members') await membersPane(pane);
      else if (key === 'emoji') await emojiPane(pane);
      else if (key === 'invites') await invitesPane(pane);
      else if (key === 'bans') await bansPane(pane);
      else if (key === 'audit') await auditPane(pane);
    } catch (err) { pane.textContent = ''; pane.append(el('p', { class: 'modal-msg err', text: err.message })); }
  };
  for (const [key, label] of tabs) {
    nav.append(el('button', { class: 'sn-item', dataset: { key }, onclick: () => renderTab(key) }, label));
  }
  modal({
    title: S.room.name, subtitle: isGroup ? 'Group settings' : 'Conversation settings',
    body: el('div', { class: 'settings-layout', style: 'margin:-18px -20px' }, nav, pane),
    wide: true,
  });
  await renderTab(tab);
}

async function overviewPane(pane, isGroup) {
  pane.textContent = '';
  const canEdit = !isGroup || S.permissions.manageRoom;
  const name = el('input', { type: 'text', value: S.room.name, maxlength: '40', disabled: !canEdit });
  const topic = el('input', { type: 'text', value: S.room.topic || '', maxlength: '200', disabled: !canEdit });
  const nick = el('input', { type: 'text', value: S.members.find(m => m.id === String(S.user.id))?.nickname || '', maxlength: '32' });
  const slow = el('select', { disabled: !canEdit },
    ...[0, 5, 10, 30, 60, 300, 600].map(n =>
      el('option', { value: String(n), selected: n === (S.room.slowmode || 0) }, n ? `${n}s between messages` : 'Off')));
  const notify = el('select', {},
    el('option', { value: 'all', selected: S.notify === 'all' }, 'All messages'),
    el('option', { value: 'mentions', selected: S.notify === 'mentions' }, 'Mentions only'),
    el('option', { value: 'none', selected: S.notify === 'none' }, 'Nothing (mute)'));
  const msg = msgLine();

  pane.append(
    el('h4', { text: 'Overview' }),
    el('p', { class: 'sp-note', text: canEdit ? 'Changes apply for everyone.' : 'Only admins can change group settings.' }),
    field(isGroup ? 'Group name' : 'Conversation name', name),
    isGroup ? field('Topic', topic) : null,
    field('Your nickname here', nick, 'Only in this conversation.'),
    isGroup ? field('Slowmode', slow, 'Admins are exempt.') : null,
    field('Notifications', notify),
    el('button', {
      class: 'btn-primary',
      onclick: async () => {
        try {
          await api(`/api/rooms/${S.code}/settings`, { method: 'POST', body: { name: name.value, topic: topic.value, slowmode: Number(slow.value) } });
          await api(`/api/rooms/${S.code}/nickname`, { method: 'POST', body: { nickname: nick.value } });
          await api(`/api/rooms/${S.code}/notify`, { method: 'POST', body: { level: notify.value } });
          S.notify = notify.value;
          msg.className = 'modal-msg ok'; msg.textContent = 'Saved.';
          await actions.refreshRooms(); actions.syncState();
        } catch (err) { msg.className = 'modal-msg err'; msg.textContent = err.message; }
      },
    }, 'Save changes'),
    msg,
    el('div', { style: 'margin-top:22px;padding-top:16px;border-top:1px solid var(--border)' },
      el('h4', { text: 'Danger zone' }),
      el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;margin-top:10px' },
        el('button', {
          class: 'btn-ghost',
          onclick: async () => {
            if (!confirm('Leave this conversation?')) return;
            try {
              await api(`/api/rooms/${S.code}/leave`, { method: 'POST' });
              closeModal(); S.code = null; await actions.refreshRooms();
              window.dispatchEvent(new CustomEvent('quasar:showempty'));
            } catch (err) { toast(err.message, 'err'); }
          },
        }, isGroup ? 'Leave group' : 'Leave conversation'),
        S.permissions.deleteRoom ? el('button', {
          class: 'btn-danger',
          onclick: async () => {
            if (!confirm('Delete this group and all its messages? This cannot be undone.')) return;
            try {
              await api(`/api/rooms/${S.code}/delete`, { method: 'POST' });
              closeModal(); S.code = null; await actions.refreshRooms();
              window.dispatchEvent(new CustomEvent('quasar:showempty'));
            } catch (err) { toast(err.message, 'err'); }
          },
        }, 'Delete group') : null)));
}

async function membersPane(pane) {
  const res = await api(`/api/rooms/${S.code}/state?since=${S.seq}&rev=${S.rev}`);
  const members = res.members || S.members;
  pane.textContent = '';
  pane.append(el('h4', { text: `Members — ${members.length}` }),
    el('p', { class: 'sp-note', text: 'Owners can transfer ownership. Admins can manage members.' }));
  if (S.room.kind === 'dm') {
    pane.append(el('button', {
      class: 'btn-ghost',
      onclick: () => {
        const username = prompt('Username to add:');
        if (!username) return;
        api(`/api/rooms/${S.code}/add-member`, { method: 'POST', body: { username } })
          .then(() => { toast('Added', 'ok'); actions.syncState(); actions.refreshRooms(); roomSettingsDialog('members'); })
          .catch(err => toast(err.message, 'err'));
      },
    }, '+ Add someone'));
  }
  for (const m of members) {
    const row = el('div', { class: 'member-manage' },
      avatarNode(m, 'ci-avatar', m.presence),
      el('div', { class: 'mm-main' },
        el('div', { class: 'fr-name', text: m.displayName }),
        el('div', { class: 'fr-sub', text: '@' + (m.usernameDisplay || m.username) + (m.mutedUntil && m.mutedUntil > Date.now() ? ' · timed out' : '') })));
    const isMe = String(m.id) === String(S.user.id);
    if (S.permissions.manageRoles && !isMe && m.role !== 'owner') {
      const sel = el('select', {
        onchange: async e => {
          try {
            await api(`/api/rooms/${S.code}/members/role`, { method: 'POST', body: { userId: m.id, role: e.target.value } });
            toast('Role updated', 'ok'); actions.syncState(); roomSettingsDialog('members');
          } catch (err) { toast(err.message, 'err'); }
        },
      }, ...['member', 'admin', ...(S.permissions.transferOwnership ? ['owner'] : [])]
        .map(r => el('option', { value: r, selected: r === m.role }, r[0].toUpperCase() + r.slice(1))));
      row.append(sel);
    } else {
      row.append(el('span', { class: 'role-tag' + (m.role === 'owner' ? ' owner' : ''), text: m.role }));
    }
    if (!isMe && (S.permissions.kick || S.permissions.timeout) && m.role !== 'owner') {
      row.append(el('button', {
        class: 'icon-btn', title: 'Moderate',
        onclick: e => {
          const r = e.currentTarget.getBoundingClientRect();
          contextMenu(r.left, r.bottom, [
            ...(S.permissions.timeout ? [
              { label: 'Timeout 5 min', action: () => timeout(m.username, 5) },
              { label: 'Timeout 1 hour', action: () => timeout(m.username, 60) },
              { label: 'Remove timeout', action: () => timeout(m.username, 0) },
            ] : []),
            ...(S.permissions.kick ? [{ sep: true }, { label: 'Kick', danger: true, action: () => kick(m.username) }] : []),
            ...(S.permissions.ban ? [{ label: 'Ban', danger: true, action: () => ban(m.username) }] : []),
          ]);
        },
      }, '⋯'));
    }
    pane.append(row);
  }
}

async function emojiPane(pane) {
  // Read the list straight from the server: a concurrent websocket sync may
  // still be in flight, and S.emoji would then be stale.
  const fresh = await api(`/api/rooms/${S.code}/state?since=${S.seq}&rev=-1`);
  S.emoji = fresh.emoji || [];
  pane.textContent = '';
  pane.append(el('h4', { text: 'Custom emoji' }),
    el('p', { class: 'sp-note', text: `Use them with :name: and as reactions. BOOST: up to ${NITRO.emojiPerRoom} per chat, and everyone can use them in every chat — animated GIF emoji included.` }));
  const grid = el('div', { class: 'emoji-grid' });
  for (const e of S.emoji) {
    grid.append(el('div', { class: 'emoji-tile', title: ':' + e.name + ':' },
      el('img', { src: e.url, alt: e.name }),
      el('button', {
        class: 'del', title: 'Remove',
        onclick: async () => {
          try {
            await api(`/api/rooms/${S.code}/remove-emoji`, { method: 'POST', body: { name: e.name } });
            toast('Removed', 'ok'); actions.syncState(); roomSettingsDialog('emoji');
          } catch (err) { toast(err.message, 'err'); }
        },
      }, '✕')));
  }
  if (!S.emoji.length) grid.append(el('p', { class: 'empty-note', text: 'No custom emoji yet.' }));
  const nameInput = el('input', { type: 'text', placeholder: 'name e.g. blobwave', maxlength: '32' });
  const fileInput = el('input', { type: 'file', accept: 'image/*' });
  const msg = msgLine();
  pane.append(grid, el('div', { class: 'section-label', text: 'Add emoji' }),
    field('Name', nameInput, 'Letters, numbers and underscores.'),
    field('Image', fileInput, 'PNG, GIF or WebP works best.'),
    el('button', {
      class: 'btn-primary',
      onclick: async () => {
        const file = fileInput.files?.[0];
        const name = nameInput.value.trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
        if (!file || name.length < 2) { msg.className = 'modal-msg err'; msg.textContent = 'Pick an image and a name.'; return; }
        try {
          const ready = await prepareImage(file, { maxEdge: 256 });
          const up = await uploadBlob(ready);
          await api(`/api/rooms/${S.code}/emoji`, { method: 'POST', body: { name, key: up.key } });
          await refreshEmoji();
          toast('Emoji added', 'ok');
          await actions.syncState();
          roomSettingsDialog('emoji');
        } catch (err) { msg.className = 'modal-msg err'; msg.textContent = err.message; }
      },
    }, 'Add emoji'), msg);
}

async function invitesPane(pane) {
  const res = await api(`/api/rooms/${S.code}/invites`);
  pane.textContent = '';
  pane.append(el('h4', { text: 'Invite links' }),
    el('p', { class: 'sp-note', text: 'Revoke a link to stop it working immediately.' }),
    el('button', { class: 'btn-primary', onclick: () => inviteDialog(S.code, S.room.name) }, 'Create invite'));
  for (const inv of res.invites) {
    pane.append(el('div', { class: 'session-row' },
      el('div', { class: 'sr-main' },
        el('strong', { text: inv.code }),
        el('span', { text: `${inv.uses}${inv.maxUses ? '/' + inv.maxUses : ''} uses · by ${inv.by || 'unknown'}`
          + (inv.expiresAt ? ` · expires ${relTime(inv.expiresAt).replace(' ago', '')}` : ' · never expires') })),
      el('button', {
        class: 'btn-ghost',
        onclick: async () => {
          try {
            await api(`/api/rooms/${S.code}/revoke-invite`, { method: 'POST', body: { inviteCode: inv.code } });
            toast('Revoked', 'ok'); roomSettingsDialog('invites');
          } catch (err) { toast(err.message, 'err'); }
        },
      }, 'Revoke')));
  }
  if (!res.invites.length) pane.append(el('p', { class: 'empty-note', text: 'No active invites.' }));
}

async function bansPane(pane) {
  const res = await api(`/api/rooms/${S.code}/bans`);
  pane.textContent = '';
  pane.append(el('h4', { text: `Bans — ${res.bans.length}` }));
  for (const b of res.bans) {
    pane.append(el('div', { class: 'session-row' },
      avatarNode(b.user, 'ci-avatar'),
      el('div', { class: 'sr-main' },
        el('strong', { text: b.user.displayName }),
        el('span', { text: '@' + (b.user.usernameDisplay || b.user.username) + (b.reason ? ' · ' + b.reason : '') })),
      el('button', {
        class: 'btn-ghost',
        onclick: async () => {
          try {
            await api(`/api/rooms/${S.code}/members/unban`, { method: 'POST', body: { userId: b.user.id } });
            toast('Unbanned', 'ok'); roomSettingsDialog('bans');
          } catch (err) { toast(err.message, 'err'); }
        },
      }, 'Unban')));
  }
  if (!res.bans.length) pane.append(el('p', { class: 'empty-note', text: 'Nobody is banned.' }));
}

async function auditPane(pane) {
  const res = await api(`/api/rooms/${S.code}/audit`);
  pane.textContent = '';
  pane.append(el('h4', { text: 'Audit log' }), el('p', { class: 'sp-note', text: 'Moderation actions, newest first.' }));
  const LABEL = {
    'member.join': 'joined the group', 'member.kick': 'kicked', 'member.ban': 'banned',
    'member.unban': 'unbanned', 'member.timeout': 'timed out', 'member.role': 'changed the role of',
    'message.delete': 'deleted a message by', 'room.update': 'updated group settings',
    'invite.create': 'created an invite', 'invite.revoke': 'revoked an invite',
    'ownership.transfer': 'transferred ownership to',
  };
  for (const e of res.entries) {
    const parts = [e.actor?.displayName || 'Someone', LABEL[e.action] || e.action];
    if (e.target) parts.push(e.target.displayName);
    if (e.detail?.minutes != null) parts.push(e.detail.minutes ? `for ${e.detail.minutes} min` : '(removed)');
    if (e.detail?.role) parts.push(`→ ${e.detail.role}`);
    pane.append(el('div', { class: 'audit-row' },
      el('div', { text: parts.join(' ') }),
      el('div', { class: 'ar-time', text: fullTime(e.ts) })));
  }
  if (!res.entries.length) pane.append(el('p', { class: 'empty-note', text: 'Nothing logged yet.' }));
}

/* ── account settings ────────────────────────────────────────────────── */

export function settingsDialog(tab = 'account') {
  const tabs = [
    ['account', 'My account'], ['boost', 'BOOST'], ['profile', 'Profile'], ['appearance', 'Appearance'],
    ['notifications', 'Notifications'], ['privacy', 'Privacy & safety'],
    ['sessions', 'Devices'], ['data', 'Your data'], ['desktop', 'Desktop app'], ['shortcuts', 'Keybinds'],
  ];
  if (S.user?.isOwner || S.user?.isStaff) tabs.splice(2, 0, ['moderation', '🛡 Site bans']);
  const nav = el('div', { class: 'settings-nav' }, el('div', { class: 'sn-title', text: 'User settings' }));
  const pane = el('div', { class: 'settings-pane' });
  const render = async key => {
    [...nav.querySelectorAll('.sn-item')].forEach(c => c.classList.toggle('active', c.dataset.key === key));
    pane.textContent = '';
    try {
      if (key === 'account') accountPane(pane);
      else if (key === 'boost') await boostPane(pane);
      else if (key === 'profile') profilePane(pane);
      else if (key === 'appearance') appearancePane(pane);
      else if (key === 'notifications') notificationsPane(pane);
      else if (key === 'moderation') await moderationPane(pane);
      else if (key === 'privacy') privacyPane(pane);
      else if (key === 'sessions') await sessionsPane(pane);
      else if (key === 'data') dataPane(pane);
      else if (key === 'desktop') desktopPane(pane);
      else if (key === 'shortcuts') shortcutsPane(pane);
    } catch (err) { pane.append(el('p', { class: 'modal-msg err', text: err.message })); }
  };
  for (const [key, label] of tabs) {
    nav.append(el('button', { class: 'sn-item', dataset: { key }, onclick: () => render(key) }, label));
  }
  nav.append(el('div', { class: 'sn-title' }),
    el('button', {
      class: 'sn-item danger',
      onclick: async () => {
        try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
        closeModal();
        window.dispatchEvent(new CustomEvent('quasar:signout'));
      },
    }, 'Sign out'));
  modal({
    title: 'Settings', body: el('div', { class: 'settings-layout', style: 'margin:-18px -20px' }, nav, pane),
    wide: true,
  });
  render(tab);
}

const toggleRow = (title, note, value, onChange) => {
  const t = el('button', { class: 'toggle' + (value ? ' on' : ''), role: 'switch', 'aria-checked': String(!!value), 'aria-label': title });
  t.addEventListener('click', () => {
    t.classList.toggle('on');
    const on = t.classList.contains('on');
    t.setAttribute('aria-checked', String(on));
    onChange(on);
  });
  return el('div', { class: 'setting-row' },
    el('div', { class: 'sr-text' }, el('strong', { text: title }), el('span', { text: note })), t);
};

function accountPane(pane) {
  const u = S.user;
  const card = el('div', { class: 'profile-card' },
    el('div', { class: 'profile-banner', style: bannerStyle(u) }),
    el('div', { class: 'profile-inner' },
      paintAvatar(el('div', { class: 'profile-avatar' }), u),
      el('div', { class: 'profile-name' }, u.displayName,
        u.isOwner ? ownerTag() : (u.isStaff ? staffTag() : null), (u.boost ?? u.nitro) ? boostTag() : null),
      u.isOwner ? el('div', { class: 'profile-owner-line', text: 'Runs this QUASAR site' })
        : (u.isStaff ? el('div', { class: 'profile-staff-line', text: 'Staff — helps run this site' }) : null),
      el('div', { class: 'profile-user', text: '@' + (u.usernameDisplay || u.username) })));
  const statusLabel = { online: '🟢 Online', idle: '🌙 Idle', dnd: '⛔ Do not disturb', invisible: '⚫ Invisible' }[u.status] || '🟢 Online';
  const statusRow = el('div', { class: 'setting-row' },
    el('div', { class: 'sr-text' },
      el('strong', { text: 'Your status' }),
      el('span', { text: u.statusText ? `${u.statusEmoji || ''} ${u.statusText}`.trim() : statusLabel })),
    el('button', { class: 'btn-ghost', onclick: () => { closeModal(); statusDialog(); } }, 'Change'));
  const current = el('input', { type: 'password', autocomplete: 'current-password' });
  const next = el('input', { type: 'password', autocomplete: 'new-password' });
  const others = el('button', { class: 'toggle on', role: 'switch', 'aria-label': 'Sign out other devices' });
  others.addEventListener('click', () => others.classList.toggle('on'));
  const msg = msgLine();
  pane.append(card,
    el('h4', { text: 'Status' }), statusRow,
    el('h4', { text: 'Password' }),
    el('p', { class: 'sp-note', text: 'There is no email on your account, so there is no password reset. Keep it safe.' }),
    field('Current password', current), field('New password', next, 'At least 8 characters.'),
    el('div', { class: 'setting-row' },
      el('div', { class: 'sr-text' }, el('strong', { text: 'Sign out other devices' }),
        el('span', { text: 'Recommended if you think someone else has your password.' })), others),
    el('button', {
      class: 'btn-primary',
      onclick: async () => {
        try {
          await api('/api/me/password', { method: 'POST', body: { current: current.value, next: next.value, signOutOthers: others.classList.contains('on') } });
          msg.className = 'modal-msg ok'; msg.textContent = 'Password changed.';
          current.value = ''; next.value = '';
        } catch (err) { msg.className = 'modal-msg err'; msg.textContent = err.message; }
      },
    }, 'Change password'), msg);
}

function profilePane(pane) {
  const u = S.user;
  const username = el('input', {
    type: 'text', value: u.usernameDisplay || u.username, maxlength: '20',
    spellcheck: 'false', autocomplete: 'username',
  });
  const display = el('input', { type: 'text', value: u.displayName, maxlength: '32' });
  const pronouns = el('input', { type: 'text', value: u.pronouns || '', maxlength: '24', placeholder: 'e.g. she/her' });
  const bio = el('textarea', { rows: '3', maxlength: '190', placeholder: 'Tell people about yourself' }, u.bio || '');
  const emojiBtn = el('button', { class: 'emoji-pick', type: 'button', 'data-emoji-anchor': '1', text: u.emoji });
  // avatarKey: undefined = leave the current picture alone, string = a newly
  // uploaded key, null = explicitly removed. Starting at null would silently
  // delete an existing avatar on every profile save.
  let emoji = u.emoji, color = u.color, banner = u.banner || '#8b5cf6', avatarKey, bannerKey;
  emojiBtn.addEventListener('click', () => openEmojiPicker(emojiBtn, c => { emoji = c; emojiBtn.textContent = c; paint(); }));
  const swatches = el('div', { class: 'swatches' });
  const bannerSwatches = el('div', { class: 'swatches' });
  const preview = paintAvatar(el('div', { class: 'avatar-preview' }), u);
  const profileMaxMb = mb(NITRO.profileMaxBytes);
  const bannerHint = el('span', { class: 'banner-hint', text: `Drop a picture (up to ${profileMaxMb} MB), or click to choose` });
  const bannerFile = el('input', { type: 'file', accept: 'image/*', class: 'hidden' });
  const bannerPreview = el('label', { class: 'banner-drop', title: 'Banner picture' },
    bannerHint, bannerFile);
  const bannerRemove = el('button', {
    class: 'btn-ghost hidden', type: 'button', style: 'margin:-6px 0 12px',
    onclick: () => { bannerKey = null; paint(); },
  }, 'Remove banner picture');
  const paint = () => {
    const src = avatarKey === undefined ? u.avatar : (avatarKey ? `/api/files/${avatarKey}` : null);
    paintAvatar(preview, { emoji, color, avatar: src });
    const pic = bannerKey === undefined ? u.bannerImage : (bannerKey ? `/api/files/${bannerKey}` : null);
    bannerPreview.style.background = pic ? '' : banner;
    bannerPreview.style.backgroundImage = pic ? `url("${pic}")` : 'none';
    bannerHint.classList.toggle('hidden', !!pic);
    bannerRemove.classList.toggle('hidden', !pic);
    removeBtn.classList.toggle('hidden', !src);
  };
  for (const c of PALETTE) {
    const s = el('button', { class: 'swatch' + (c === color ? ' active' : ''), style: `background:${c}`, 'aria-label': 'Colour ' + c });
    s.addEventListener('click', () => { color = c; [...swatches.children].forEach(x => x.classList.remove('active')); s.classList.add('active'); paint(); });
    swatches.append(s);
    const b = el('button', { class: 'swatch' + (c === banner ? ' active' : ''), style: `background:${c}`, 'aria-label': 'Banner ' + c });
    b.addEventListener('click', () => {
      banner = c; bannerKey = null;
      [...bannerSwatches.children].forEach(x => x.classList.remove('active')); b.classList.add('active'); paint();
    });
    bannerSwatches.append(b);
  }
  const file = el('input', { type: 'file', accept: 'image/*', class: 'hidden' });
  const msg = msgLine();
  const usernameField = field('Username', username, ' ');
  const displayField = field('Display name', display, ' ');
  const cooldownText = (nextAt, period) => nextAt && nextAt > Date.now()
    ? `Next change ${new Date(nextAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`
    : `You can change this now. ${period}`;
  const updateCooldowns = () => {
    const current = S.user;
    username.disabled = !!current.nextUsernameChangeAt && current.nextUsernameChangeAt > Date.now();
    display.disabled = !!current.nextDisplayNameChangeAt && current.nextDisplayNameChangeAt > Date.now();
    usernameField.querySelector('.field-hint').textContent =
      cooldownText(current.nextUsernameChangeAt, 'Username changes are limited to once a month.');
    displayField.querySelector('.field-hint').textContent =
      cooldownText(current.nextDisplayNameChangeAt, 'Display-name changes are limited to once every 2 weeks.');
  };
  updateCooldowns();
  const DROP_HINT = `Drop an image here, or click to choose. Up to ${profileMaxMb} MB.`;
  const dropHint = el('div', { class: 'field-hint', text: DROP_HINT });

  const removeBtn = el('button', {
    class: 'btn-ghost hidden', type: 'button',
    onclick: async () => {
      try {
        const res = await api('/api/me/profile', { method: 'POST', body: { avatarKey: null } });
        S.user = { ...S.user, ...res.user };
        avatarKey = null; u.avatar = null;
        window.dispatchEvent(new CustomEvent('quasar:me')); paint();
        msg.className = 'modal-msg ok'; msg.textContent = 'Picture removed.';
      } catch (err) { msg.className = 'modal-msg err'; msg.textContent = err.message; }
    },
  }, 'Remove picture');

  // Upload and apply straight away, so a dropped picture is never lost by
  // closing the dialog without pressing "Save profile".
  const useFile = async f => {
    if (!f) return;
    if (!f.type.startsWith('image/')) {
      msg.className = 'modal-msg err'; msg.textContent = 'That file is not an image.'; return;
    }
    if (f.type === 'image/gif' && !NITRO.animatedAvatar) {
      msg.className = 'modal-msg err';
      msg.textContent = 'An animated picture needs BOOST. A still photo works for everyone.';
      return;
    }
    dropHint.textContent = 'Preparing…';
    try {
      const ready = await prepareImage(f, { maxEdge: null, maxBytes: NITRO.profileMaxBytes, strictMaxBytes: true });
      dropHint.textContent = 'Uploading…';
      const up = await uploadBlob(ready, {
        purpose: 'profile',
        onProgress: f2 => { dropHint.textContent = `Uploading… ${Math.round(f2 * 100)}%`; },
      });
      dropHint.textContent = 'Checking…';
      if (!await probeImage(up.url)) {
        throw new Error('The picture reached the server but could not be read back, so it was not saved. Please try again.');
      }
      const res = await api('/api/me/profile', { method: 'POST', body: { avatarKey: up.key } });
      S.user = { ...S.user, ...res.user };
      avatarKey = up.key; u.avatar = res.user.avatar;
      window.dispatchEvent(new CustomEvent('quasar:me'));
      paint();
      msg.className = 'modal-msg ok'; msg.textContent = 'Profile picture updated.';
    } catch (err) {
      msg.className = 'modal-msg err'; msg.textContent = err.message;
    } finally {
      dropHint.textContent = DROP_HINT;
      file.value = '';
    }
  };

  file.addEventListener('change', () => useFile(file.files?.[0]));

  const useBanner = async f => {
    if (!f) return;
    if (!NITRO.bannerPicture) {
      msg.className = 'modal-msg err';
      msg.textContent = 'A banner picture needs BOOST. Ask the owner or staff to gift it to you.';
      return;
    }
    if (!f.type.startsWith('image/')) {
      msg.className = 'modal-msg err'; msg.textContent = 'A banner must be an image.'; return;
    }
    bannerHint.textContent = 'Preparing…';
    bannerHint.classList.remove('hidden');
    try {
      const ready = await prepareImage(f, { maxEdge: null, maxBytes: NITRO.profileMaxBytes, strictMaxBytes: true });
      bannerHint.textContent = 'Uploading…';
      const up = await uploadBlob(ready, {
        purpose: 'profile',
        onProgress: p => { bannerHint.textContent = `Uploading… ${Math.round(p * 100)}%`; },
      });
      bannerHint.textContent = 'Checking…';
      if (!await probeImage(up.url)) {
        throw new Error('The picture reached the server but could not be read back, so it was not saved. Please try again.');
      }
      const res = await api('/api/me/profile', { method: 'POST', body: { bannerKey: up.key } });
      S.user = { ...S.user, ...res.user };
      bannerKey = up.key; u.bannerImage = res.user.bannerImage;
      window.dispatchEvent(new CustomEvent('quasar:me'));
      paint();
      msg.className = 'modal-msg ok'; msg.textContent = 'Banner updated.';
    } catch (err) {
      msg.className = 'modal-msg err'; msg.textContent = err.message;
    } finally {
      bannerHint.textContent = `Drop a picture (up to ${profileMaxMb} MB), or click to choose`;
      bannerFile.value = '';
      paint();
    }
  };
  bannerFile.addEventListener('change', () => useBanner(bannerFile.files?.[0]));
  for (const ev of ['dragenter', 'dragover']) {
    bannerPreview.addEventListener(ev, e => { e.preventDefault(); e.stopPropagation(); bannerPreview.classList.add('over'); });
  }
  for (const ev of ['dragleave', 'dragend']) {
    bannerPreview.addEventListener(ev, () => bannerPreview.classList.remove('over'));
  }
  bannerPreview.addEventListener('drop', e => {
    e.preventDefault(); e.stopPropagation();
    bannerPreview.classList.remove('over');
    useBanner(e.dataTransfer?.files?.[0]);
  });

  // A <label> wrapping the hidden input makes the whole zone click-to-choose,
  // which is also what opens the photo picker on a phone.
  const dropZone = el('label', { class: 'avatar-drop', title: DROP_HINT },
    preview,
    el('div', { class: 'avatar-drop-text' }, el('strong', { text: 'Profile picture' }), dropHint),
    file);
  for (const ev of ['dragenter', 'dragover']) {
    dropZone.addEventListener(ev, e => { e.preventDefault(); e.stopPropagation(); dropZone.classList.add('over'); });
  }
  for (const ev of ['dragleave', 'dragend']) {
    dropZone.addEventListener(ev, () => dropZone.classList.remove('over'));
  }
  dropZone.addEventListener('drop', e => {
    e.preventDefault(); e.stopPropagation();
    dropZone.classList.remove('over');
    useFile(e.dataTransfer?.files?.[0]);
  });
  pane.append(
    el('h4', { text: 'Profile' }),
    el('p', { class: 'sp-note', text: 'This is what other people see when they click your name.' }),
    el('div', { class: 'avatar-row' }, dropZone,
      el('div', {}, emojiBtn, el('div', { class: 'field-hint', text: 'Emoji avatar' }))),
    el('div', { style: 'margin:-4px 0 12px' }, removeBtn),
    field('Accent colour', swatches),
    field('Banner picture', bannerPreview, NITRO.bannerPicture
      ? `BOOST: use a photo or an animated GIF up to ${profileMaxMb} MB. A colour works too.`
      : 'Needs BOOST — ask the owner or staff to gift it. Banner colours work for everyone.'),
    bannerRemove,
    field('Banner colour', bannerSwatches),
    usernameField, displayField, field('Pronouns', pronouns), field('About me', bio),
    el('div', { style: 'display:flex;gap:8px;margin-top:6px' },
      el('button', {
        class: 'btn-primary',
        onclick: async () => {
          try {
            const body = {
              username: username.value,
              displayName: display.value,
              pronouns: pronouns.value,
              bio: bio.value,
              emoji, color, banner,
            };
            if (avatarKey !== undefined) body.avatarKey = avatarKey;
            if (bannerKey !== undefined) body.bannerKey = bannerKey;
            const res = await api('/api/me/profile', { method: 'POST', body });
            S.user = { ...S.user, ...res.user };
            window.dispatchEvent(new CustomEvent('quasar:me'));
            updateCooldowns();
            msg.className = 'modal-msg ok'; msg.textContent = 'Profile saved.';
            paint();
          } catch (err) { msg.className = 'modal-msg err'; msg.textContent = err.message; }
        },
      }, 'Save profile')),
    msg);
  paint();
}


async function legacyBoostPane(pane) {
  const info = await api('/api/nitro').catch(() => null);
  const powers = await api('/api/admin/whoami').catch(() => ({ moderator: false }));
  const has = info?.enabled === true;
  // Show the BOOST numbers in the perk list either way, so a locked account can
  // see what a gift would actually unlock.
  const unlimited = info?.uploads?.unlimited === true || info?.uploads?.nitroMaxBytes === Number.MAX_SAFE_INTEGER;
  const maxMb = Math.round((info?.uploads?.nitroMaxBytes ?? 52428800) / 1048576);
  const quotaMb = info?.uploads?.quotaUnlimited ? null : (info?.uploads?.quotaMb ?? 500);
  const perRoom = has ? (info?.emojiPerRoom ?? 200) : 200;
  const chars = 4000;
  const nowMb = Math.round((info?.uploads?.maxBytes ?? 8388608) / 1048576);

  const perk = (title, note) => el('div', { class: 'nitro-perk' },
    el('span', { class: 'np-tick', text: String.fromCodePoint(0x2713) }),
    el('div', {}, el('strong', { text: title }), el('span', { text: note })));
  const missing = (title, note) => el('div', { class: 'nitro-perk off' },
    el('span', { class: 'np-tick', text: String.fromCodePoint(0x2715) }),
    el('div', {}, el('strong', { text: title }), el('span', { text: note })));

  pane.append(
    el('div', { class: 'nitro-hero' },
      el('div', { class: 'nh-title' }, String.fromCodePoint(0x2728) + ' BOOST'),
      el('div', { class: 'nh-sub', text: info?.enabled
        ? 'You have BOOST. Every perk below is switched on for your account.'
        : 'BOOST is a gift. The owner or staff can hand it to whoever they like — ask them.' }),
      info?.enabled ? boostTag() : el('span', { class: 'nitro-locked', text: 'Not on this account yet' })),
    el('h4', { text: has ? 'What you get' : 'What a gift unlocks' }),
    perk(
      unlimited ? 'Bigger files — no file-size limit' : `Bigger files — ${maxMb} MB each`,
      unlimited
        ? 'Send large videos and files to friends. Files travel in pieces so they can upload reliably.'
        : `With ${quotaMb} MB of storage per account. Big files are sent in pieces so they arrive on Netlify.`,
    ),
    perk('Animated profile picture', 'Upload a GIF or animated WebP and it keeps moving everywhere.'),
    perk('Banner picture', 'Put a photo or GIF at the top of your profile, not just a colour.'),
    perk('Custom emoji in every chat', `Emoji added in one chat work in all of them, including as reactions. Up to ${perRoom} per chat, animated ones included.`),
    perk('Jumbo emoji', 'A message that is only emoji shows them big.'),
    perk(`Long messages — ${chars} characters`, 'Four times the usual chat limit.'),
    perk('BOOST badge', 'The custom comet badge on your profile, visible to everyone.'),
    has ? null : el('p', { class: 'sp-note', text: `Right now your account has: ${nowMb} MB per file, ${info?.uploads?.quotaMb ?? 200} MB of storage, ${info?.emojiPerRoom ?? 50} custom emoji per chat (usable in that chat only), 2000-character messages, and a banner colour instead of a picture. Everything else in QUASAR is free for everyone.` }),
    el('h4', { text: 'What is not here' }),
    missing('Call paywalls', 'Voice and video calls are available to everyone.'),
    missing('Paid call minutes', 'Calls do not use paid minutes or a BOOST limit.'),
    missing('Server boosts', 'QUASAR has group chats, not servers, so there is nothing to boost.'),
    el('p', { class: 'sp-note', text: 'These are the perks that genuinely work on this site. Anything that would need paid infrastructure was left out on purpose.' }),
  );

  if (powers.moderator) {
    const giftName = el('input', { type: 'text', placeholder: 'username to gift BOOST to', spellcheck: 'false' });
    const giftMsg = msgLine();
    const roster = el('div', { class: 'nitro-roster' });
    const loadRoster = async () => {
      roster.textContent = '';
      try {
        const { people } = await api('/api/admin/nitro');
        if (!people.length) { roster.append(el('p', { class: 'empty-note', text: 'Nobody yet.' })); return; }
        for (const p of people) {
          roster.append(el('div', { class: 'nitro-person' },
            el('span', { text: p.displayName + ' (@' + (p.usernameDisplay || p.username) + ')' }),
            el('span', { class: 'np-why', text: p.isOwner ? 'owner' : (p.isStaff ? 'staff' : (p.giftedBy ? 'gifted by ' + p.giftedBy : 'gifted')) }),
            (!p.isOwner && !p.isStaff) ? el('button', {
              class: 'btn-ghost',
              onclick: async () => {
                try {
                  await api('/api/admin/nitro', { method: 'POST', body: { username: p.username, on: false } });
                  giftMsg.className = 'modal-msg ok'; giftMsg.textContent = 'Taken back.';
                  await loadRoster();
                } catch (err) { giftMsg.className = 'modal-msg err'; giftMsg.textContent = err.message; }
              },
            }, 'Remove') : null));
        }
      } catch (err) { roster.append(el('p', { class: 'modal-msg err', text: err.message })); }
    };
    pane.append(
      el('h4', { text: powers.owner ? 'Gift BOOST (owner)' : 'Gift BOOST (staff)' }),
      el('p', { class: 'sp-note', text: 'Type a username and press Gift. They get the badge and every perk above, immediately.' }),
      field('Username', giftName),
      el('div', { style: 'display:flex;gap:8px;margin-bottom:10px' },
        el('button', {
          class: 'btn-primary',
          onclick: async () => {
            try {
              await api('/api/admin/nitro', { method: 'POST', body: { username: giftName.value.trim(), on: true } });
              giftMsg.className = 'modal-msg ok'; giftMsg.textContent = 'BOOST gifted ✨';
              giftName.value = '';
              await loadRoster();
            } catch (err) { giftMsg.className = 'modal-msg err'; giftMsg.textContent = err.message; }
          },
        }, '✨ Gift BOOST')),
      giftMsg,
      el('div', { class: 'section-label', text: 'Who has it' }), roster);
    await loadRoster();
  }
}

/* ── the original QUASAR BOOST experience ─────────────────────────────── */

async function boostPane(pane) {
  const info = await api('/api/nitro').catch(() => null);
  const powers = await api('/api/admin/whoami').catch(() => ({ moderator: false }));
  const has = info?.enabled === true;
  const unlimited = info?.uploads?.unlimited === true || info?.uploads?.nitroMaxBytes === Number.MAX_SAFE_INTEGER;
  const maxMb = Math.round((info?.uploads?.nitroMaxBytes ?? 52428800) / 1048576);
  const quotaMb = info?.uploads?.quotaUnlimited ? null : (info?.uploads?.quotaMb ?? 500);
  const perRoom = has ? (info?.emojiPerRoom ?? 200) : 200;
  const nowMb = Math.round((info?.uploads?.maxBytes ?? 8388608) / 1048576);

  const perk = (title, note, icon = String.fromCodePoint(0x2713)) => el('div', { class: 'boost-perk nitro-perk' },
    el('span', { class: 'np-tick', text: icon }),
    el('div', {}, el('strong', { text: title }), el('span', { text: note })));
  const missing = (title, note) => el('div', { class: 'boost-perk nitro-perk off' },
    el('span', { class: 'np-tick', text: String.fromCodePoint(0x2715) }),
    el('div', {}, el('strong', { text: title }), el('span', { text: note })));

  pane.append(
    el('div', { class: 'boost-hero nitro-hero' },
      el('div', { class: 'boost-orbit boost-orbit-one', 'aria-hidden': 'true' }),
      el('div', { class: 'boost-orbit boost-orbit-two', 'aria-hidden': 'true' }),
      el('div', { class: 'boost-hero-copy' },
        el('div', { class: 'boost-kicker', text: 'QUASAR / POWER-UP' }),
        el('div', { class: 'boost-title' }, boostEmblem({ large: true }), el('span', { text: 'BOOST' })),
        el('div', { class: 'nh-sub', text: has
          ? 'Your account is powered up. Every BOOST perk below is switched on.'
          : 'BOOST is a gift. The owner or staff can hand it to whoever they like — ask them.' }),
        el('div', { class: 'boost-hero-actions' },
          has ? boostTag() : el('span', { class: 'nitro-locked boost-locked', text: 'Not on this account yet' }),
          el('span', { class: 'boost-orbit-label', text: has ? 'FULL POWER' : 'WAITING FOR BOOST' }))),
      el('div', { class: 'boost-hero-stat' },
        el('strong', { text: has ? 'ACTIVE' : 'LOCKED' }),
        el('span', { text: has ? 'all perks unlocked' : 'gift it to unlock' }))),
    el('div', { class: 'boost-section-head' },
      el('h4', { text: has ? 'Your BOOST toolkit' : 'What BOOST unlocks' }),
      el('p', { class: 'sp-note', text: 'A brighter profile, bigger uploads, and chat tools that travel with you.' })),
    el('div', { class: 'boost-perk-grid' },
      perk(unlimited ? 'Unlimited file size' : `Bigger files — ${maxMb} MB each`,
        unlimited ? 'Send large videos and files to friends without a size ceiling.' : `Files travel in pieces so large uploads arrive reliably. Storage: ${quotaMb ?? 'unlimited'} MB.`,
        String.fromCodePoint(0x26A1)),
      perk('Animated profile picture', 'Upload a GIF or animated WebP and keep it moving everywhere.', String.fromCodePoint(0x2728)),
      perk('Banner picture', 'Turn the top of your profile into a photo, GIF, or your own visual.', String.fromCodePoint(0x1F308)),
      perk('Emoji everywhere', `Custom emoji from one chat work in all chats and reactions. Up to ${perRoom} per chat.`, String.fromCodePoint(0x1F680)),
      perk('Jumbo emoji', 'An emoji-only message gets the big treatment.', String.fromCodePoint(0x1F4AB)),
      perk('Long messages — 4000 characters', 'Four times the usual chat limit.', String.fromCodePoint(0x1F4DD)),
      perk('BOOST badge', 'A custom comet badge on your profile, visible to everyone.', String.fromCodePoint(0x1F680))),
    has ? null : el('p', { class: 'sp-note boost-note', text: `Right now your account has: ${nowMb} MB per file, ${info?.uploads?.quotaMb ?? 200} MB of storage, ${info?.emojiPerRoom ?? 50} custom emoji per chat (usable in that chat only), 2000-character messages, and a banner colour instead of a picture. Everything else in QUASAR is free for everyone.` }),
    el('div', { class: 'boost-section-head' },
      el('h4', { text: 'Kept simple' }),
      el('p', { class: 'sp-note', text: 'BOOST powers up the account experience without hiding the core app behind a paywall.' })),
    missing('Call paywalls', 'Voice and video calls are available to everyone.'),
    missing('Server levels', 'QUASAR has group chats, not servers, so there is no server level to maintain.'),
    missing('Paid call minutes', 'Calls do not use paid minutes or a BOOST limit.'),
    el('p', { class: 'sp-note', text: 'These are the perks that genuinely work on this site. Anything that would need paid infrastructure was left out on purpose.' }),
  );

  if (powers.moderator) {
    const giftName = el('input', { type: 'text', placeholder: 'username to gift BOOST to', spellcheck: 'false' });
    const giftMsg = msgLine();
    const roster = el('div', { class: 'nitro-roster boost-roster' });
    const loadRoster = async () => {
      roster.textContent = '';
      try {
        const { people } = await api('/api/admin/nitro');
        if (!people.length) { roster.append(el('p', { class: 'empty-note', text: 'Nobody yet.' })); return; }
        for (const person of people) {
          roster.append(el('div', { class: 'nitro-person boost-person' },
            boostEmblem({ small: true }),
            el('span', { text: person.displayName + ' (@' + (person.usernameDisplay || person.username) + ')' }),
            el('span', { class: 'np-why', text: person.isOwner ? 'owner' : (person.isStaff ? 'staff' : (person.giftedBy ? 'gifted by ' + person.giftedBy : 'gifted')) }),
            (!person.isOwner && !person.isStaff) ? el('button', {
              class: 'btn-ghost',
              onclick: async () => {
                try {
                  await api('/api/admin/nitro', { method: 'POST', body: { username: person.username, on: false } });
                  giftMsg.className = 'modal-msg ok'; giftMsg.textContent = 'BOOST taken back.';
                  await loadRoster();
                } catch (err) { giftMsg.className = 'modal-msg err'; giftMsg.textContent = err.message; }
              },
            }, 'Remove') : null));
        }
      } catch (err) { roster.append(el('p', { class: 'modal-msg err', text: err.message })); }
    };
    pane.append(
      el('div', { class: 'boost-gift-box' },
        el('h4', { text: powers.owner ? 'Gift BOOST (owner)' : 'Gift BOOST (staff)' }),
        el('p', { class: 'sp-note', text: 'Type a username and press Gift. They get the badge and every perk above, immediately.' }),
        field('Username', giftName),
        el('div', { class: 'boost-gift-actions' },
          el('button', {
            class: 'btn-primary',
            onclick: async () => {
              try {
                await api('/api/admin/nitro', { method: 'POST', body: { username: giftName.value.trim(), on: true } });
                giftMsg.className = 'modal-msg ok'; giftMsg.textContent = 'BOOST gifted ✨';
                giftName.value = '';
                await loadRoster();
              } catch (err) { giftMsg.className = 'modal-msg err'; giftMsg.textContent = err.message; }
            },
          }, '✨ Gift BOOST')),
        giftMsg,
        el('div', { class: 'section-label', text: 'Who has BOOST' }), roster),
    );
    await loadRoster();
  }
}

const BOOST_UNLOCK_DURATION_MS = 4800;
const BOOST_UNLOCK_SOUND_SECONDS = BOOST_UNLOCK_DURATION_MS / 1000;
let boostUnlockLayer = null;
let boostAudioContext = null;
let boostUnlockSeenRequest = null;

/** A cinematic 4.8-second power-up soundscape, matching the visual timeline. */
function playBoostUnlockSound() {
  if (S.prefs?.sound === false) return;
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) return;
  const play = () => {
    try {
      boostAudioContext ||= new AudioContext();
      const ctx = boostAudioContext;
      const start = ctx.currentTime + .025;
      const duration = BOOST_UNLOCK_SOUND_SECONDS;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -16;
      compressor.knee.value = 18;
      compressor.ratio.value = 5;
      compressor.attack.value = .006;
      compressor.release.value = .32;
      compressor.connect(ctx.destination);

      const master = ctx.createGain();
      master.gain.setValueAtTime(.0001, start);
      master.gain.linearRampToValueAtTime(.2, start + .08);
      master.gain.setValueAtTime(.2, start + duration - .72);
      master.gain.exponentialRampToValueAtTime(.0001, start + duration);
      master.connect(compressor);

      const tone = ({ frequency, endFrequency = frequency, at = 0, length = .4, type = 'sine', level = .12, detune = 0 }) => {
        const oscillator = ctx.createOscillator();
        const gain = ctx.createGain();
        const when = start + at;
        oscillator.type = type;
        oscillator.detune.value = detune;
        oscillator.frequency.setValueAtTime(Math.max(20, frequency), when);
        oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, endFrequency), when + length);
        gain.gain.setValueAtTime(.0001, when);
        gain.gain.exponentialRampToValueAtTime(level, when + Math.min(.055, length * .22));
        gain.gain.setValueAtTime(level, when + Math.max(.06, length * .52));
        gain.gain.exponentialRampToValueAtTime(.0001, when + length);
        oscillator.connect(gain).connect(master);
        oscillator.start(when);
        oscillator.stop(when + length + .035);
      };

      tone({ frequency: 48, endFrequency: 108, at: 0, length: 1.55, type: 'sine', level: .28 });
      tone({ frequency: 73, endFrequency: 146, at: .06, length: 1.42, type: 'triangle', level: .16, detune: -7 });
      tone({ frequency: 118, endFrequency: 560, at: .12, length: 1.18, type: 'sawtooth', level: .055 });

      const noiseLength = Math.max(1, Math.floor(ctx.sampleRate * .58));
      const noiseBuffer = ctx.createBuffer(1, noiseLength, ctx.sampleRate);
      const samples = noiseBuffer.getChannelData(0);
      for (let i = 0; i < noiseLength; i++) {
        const fade = 1 - i / noiseLength;
        samples[i] = (Math.random() * 2 - 1) * fade * fade;
      }
      const noise = ctx.createBufferSource();
      const noiseFilter = ctx.createBiquadFilter();
      const noiseGain = ctx.createGain();
      noise.buffer = noiseBuffer;
      noiseFilter.type = 'bandpass';
      noiseFilter.frequency.setValueAtTime(220, start + 1.02);
      noiseFilter.frequency.exponentialRampToValueAtTime(1800, start + 1.42);
      noiseFilter.Q.value = .8;
      noiseGain.gain.setValueAtTime(.16, start + 1.02);
      noiseGain.gain.exponentialRampToValueAtTime(.0001, start + 1.58);
      noise.connect(noiseFilter).connect(noiseGain).connect(master);
      noise.start(start + 1.02);
      noise.stop(start + 1.62);

      const chord = [
        { frequency: 110, type: 'triangle', level: .16, detune: -5 },
        { frequency: 164.81, type: 'triangle', level: .13, detune: 5 },
        { frequency: 220, type: 'sine', level: .12, detune: -4 },
        { frequency: 277.18, type: 'sine', level: .1, detune: 4 },
        { frequency: 329.63, type: 'sine', level: .085, detune: -3 },
      ];
      chord.forEach((note, index) => tone({
        ...note,
        endFrequency: note.frequency * 1.025,
        at: .92 + index * .055,
        length: 3.55 - index * .12,
      }));

      const sparkleNotes = [440, 554.37, 659.25, 880, 659.25, 987.77, 1174.66];
      sparkleNotes.forEach((frequency, index) => tone({
        frequency,
        endFrequency: frequency * 1.018,
        at: 1.48 + index * .34,
        length: .68 + (index % 3) * .12,
        type: index % 2 ? 'triangle' : 'sine',
        level: .065 - index * .004,
      }));

      tone({ frequency: 1318.51, endFrequency: 1760, at: 3.56, length: .95, type: 'sine', level: .038 });
      tone({ frequency: 1975.53, endFrequency: 2637.02, at: 3.78, length: .82, type: 'sine', level: .026 });
    } catch { /* sound is decorative; the animation still works */ }
  };

  try {
    boostAudioContext ||= new AudioContext();
    if (boostAudioContext.state === 'suspended') {
      boostAudioContext.resume().then(play).catch(() => {});
    } else {
      play();
    }
  } catch { /* older browsers simply show the animation without sound */ }
}

function completeBoostUnlock() {
  NITRO.boostUnlockPending = false;
  if (boostUnlockSeenRequest) return;
  boostUnlockSeenRequest = api('/api/boost/unlock-seen', { method: 'POST' }).catch(() => {});
}

function closeBoostUnlock() {
  const layer = boostUnlockLayer;
  if (!layer) return;
  completeBoostUnlock();
  layer.classList.add('boost-unlock-leaving');
  window.setTimeout(() => {
    layer.remove();
    if (boostUnlockLayer === layer) boostUnlockLayer = null;
    document.body.classList.remove('boost-unlock-open');
  }, 320);
}

/** Full-screen, fixed-duration celebration for a newly gifted BOOST. */
export function showBoostUnlock() {
  if (boostUnlockLayer?.isConnected) return;
  boostUnlockSeenRequest = null;
  playBoostUnlockSound();

  const dust = Array.from({ length: 34 }, (_, index) => el('span', {
    class: 'boost-unlock-dust',
    style: `--particle:${index};--left:${(index * 43) % 100}%;--top:${(index * 67) % 100}%;--size:${2 + (index % 4)}px;--delay:${(index % 11) * .13}s;--drift:${(index % 7) - 3}rem`,
    'aria-hidden': 'true',
  }));
  const streaks = Array.from({ length: 12 }, (_, index) => el('span', {
    class: 'boost-unlock-streak',
    style: `--particle:${index};--left:${(index * 31) % 100}%;--top:${8 + (index % 8) * 10}%;--streak-height:${72 + (index % 5) * 38}px;--delay:${.12 + (index % 6) * .11}s;--angle:${-28 + (index % 5) * 14}deg`,
    'aria-hidden': 'true',
  }));
  const confetti = Array.from({ length: 42 }, (_, index) => el('span', {
    class: 'boost-confetti',
    style: `--particle:${index};--left:${5 + (index * 37) % 90}%;--width:${5 + (index % 4) * 2}px;--height:${10 + (index % 3) * 4}px;--delay:${index % 14};--speed:${index % 9};--drift:${(index % 11) - 5}rem;--spin:${(index % 2 ? 1 : -1) * (220 + index * 19)}deg`,
    'aria-hidden': 'true',
  }));
  const perks = ['Bigger uploads', 'Animated profile', 'Emoji everywhere', 'BOOST badge'].map((text, index) =>
    el('span', { class: 'boost-unlock-perk', style: `--item:${index}`, text }));
  const enterButton = el('button', {
    class: 'btn-primary boost-unlock-btn',
    onclick: closeBoostUnlock,
  }, 'Enter full power');

  const layer = el('div', {
    class: 'boost-unlock-back',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': 'BOOST unlocked',
    style: `--boost-duration:${BOOST_UNLOCK_SOUND_SECONDS}s`,
  },
    el('div', { class: 'boost-unlock-aurora boost-unlock-aurora-one', 'aria-hidden': 'true' }),
    el('div', { class: 'boost-unlock-aurora boost-unlock-aurora-two', 'aria-hidden': 'true' }),
    el('div', { class: 'boost-unlock-grid', 'aria-hidden': 'true' }),
    el('div', { class: 'boost-unlock-stars', 'aria-hidden': 'true' }, dust),
    el('div', { class: 'boost-unlock-streaks', 'aria-hidden': 'true' }, streaks),
    el('div', { class: 'boost-unlock-confetti', 'aria-hidden': 'true' }, confetti),
    el('div', { class: 'boost-unlock-content' },
      el('div', { class: 'boost-unlock-emblem-stage', 'aria-hidden': 'true' },
        el('div', { class: 'boost-unlock-portal' }),
        el('div', { class: 'boost-unlock-ring boost-unlock-ring-one' }),
        el('div', { class: 'boost-unlock-ring boost-unlock-ring-two' }),
        el('div', { class: 'boost-unlock-ring boost-unlock-ring-three' }),
        el('div', { class: 'boost-unlock-burst' }),
        boostEmblem({ hero: true })),
      el('div', { class: 'boost-unlock-copy' },
        el('p', { class: 'boost-unlock-kicker', text: 'QUASAR / POWER-UP ONLINE' }),
        el('h2', {}, el('span', { text: 'BOOST' }), el('strong', { text: 'UNLOCKED' })),
        el('p', { class: 'boost-unlock-sub', text: 'Your account is now running at full power.' }),
        el('div', { class: 'boost-unlock-divider' }),
        el('div', { class: 'boost-unlock-perks' }, perks)),
      el('div', { class: 'boost-unlock-bottom' },
        el('div', { class: 'boost-unlock-progress', 'aria-hidden': 'true' }, el('span')),
        enterButton)),
  );

  layer.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeBoostUnlock();
  });
  document.body.append(layer);
  document.body.classList.add('boost-unlock-open');
  boostUnlockLayer = layer;

  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  window.setTimeout(() => enterButton.focus(), reducedMotion ? 60 : 3340);
  window.setTimeout(() => {
    if (boostUnlockLayer !== layer) return;
    layer.classList.add('boost-unlock-complete');
    completeBoostUnlock();
  }, reducedMotion ? 250 : BOOST_UNLOCK_DURATION_MS);
}

/**
 * Asked once, right after creating an account. The button matters: browsers only
 * show the permission prompt inside a real tap, so we cannot fire it from the
 * signup response itself.
 */
export function notificationsWelcome(onDone = null) {
  const supported = pushSupported();
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const standalone = window.matchMedia('(display-mode: standalone)').matches
    || window.navigator.standalone === true;
  const msg = msgLine();
  const enable = el('button', { class: 'btn-primary' }, 'Turn on notifications');
  const later = el('button', { class: 'btn-ghost' }, 'Not now');

  const body = el('div', {},
    el('p', { class: 'sp-note', text: 'Get a notification when someone messages you, even with QUASAR closed. Tapping it opens that conversation.' }),
    el('p', { class: 'sp-note', text: 'You can turn this off any time in Settings → Notifications.' }),
    msg);

  if (!supported) {
    msg.className = 'modal-msg err';
    msg.textContent = ios && !standalone
      ? 'On iPhone this only works from the Home Screen app. Tap Share → "Add to Home Screen", open QUASAR from that icon, then turn this on in Settings.'
      : 'This browser cannot show notifications.';
    enable.disabled = true;
  }

  enable.addEventListener('click', async () => {
    enable.disabled = true;
    try {
      await enablePush();
      await savePrefs({ desktopNotifications: true });
      toast('Notifications on', 'ok');
      closeModal();
      if (onDone) onDone(true);
    } catch (err) {
      msg.className = 'modal-msg err';
      msg.textContent = err.message;
      enable.disabled = false;
    }
  });
  later.addEventListener('click', () => { closeModal(); if (onDone) onDone(false); });

  modal({
    title: 'Stay in the loop',
    subtitle: 'Notifications for new messages',
    body,
    footer: el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, later, enable),
  });
}

/** Owner/staff: every site-wide ban in one place, with a lift button. */
async function moderationPane(pane) {
  const powers = await api('/api/admin/whoami').catch(() => ({ moderator: false }));
  if (!powers.moderator) { pane.append(el('p', { class: 'modal-msg err', text: 'Only the owner or staff can use this.' })); return; }
  const name = el('input', { type: 'text', placeholder: 'username to ban', spellcheck: 'false' });
  const list = el('div', { class: 'nitro-roster' });
  const msg = msgLine();
  const load = async () => {
    list.textContent = '';
    try {
      const { bans } = await api('/api/admin/bans');
      if (!bans.length) { list.append(el('p', { class: 'empty-note', text: 'Nobody is banned right now.' })); return; }
      for (const b of bans) {
        const when = b.permanent ? 'forever'
          : 'until ' + new Date(b.until).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
        list.append(el('div', { class: 'nitro-person' },
          el('div', {},
            el('strong', { text: b.username ? (b.displayName || b.username) + ' (@' + b.username + ')' : 'IP ' + b.ip }),
            el('div', { class: 'np-why', text: `${when}${b.ip ? ' · account + IP' : ''}${b.by ? ' · by ' + b.by : ''}${b.reason ? ' · ' + b.reason : ''}` })),
          el('button', {
            class: 'btn-ghost',
            onclick: async () => {
              try {
                await api('/api/admin/unban', { method: 'POST', body: { id: b.id } });
                msg.className = 'modal-msg ok'; msg.textContent = 'Ban lifted.';
                await load();
              } catch (err) { msg.className = 'modal-msg err'; msg.textContent = err.message; }
            },
          }, 'Lift')));
      }
    } catch (err) { list.append(el('p', { class: 'modal-msg err', text: err.message })); }
  };
  pane.append(
    el('h4', { text: 'Site bans' }),
    el('p', { class: 'sp-note', text: 'A site ban blocks the account on every device. Add the IP as well to stop new accounts from the same connection. Pick any length, or forever.' }),
    field('Username', name),
    el('div', { style: 'display:flex;gap:8px;margin-bottom:10px' },
      el('button', {
        class: 'btn-danger',
        onclick: () => {
          const u = name.value.trim();
          if (!u) { msg.className = 'modal-msg err'; msg.textContent = 'Type a username first.'; return; }
          banDialog(u, load);
        },
      }, 'Ban…')),
    msg,
    el('div', { class: 'section-label', text: 'Active bans' }), list);
  await load();
}

function appearancePane(pane) {
  const themeSeg = el('div', { class: 'seg' },
    ...['dark', 'light'].map(t => el('button', {
      class: S.prefs.theme === t ? 'active' : '',
      onclick: e => {
        savePrefs({ theme: t });
        [...e.currentTarget.parentNode.children].forEach(c => c.classList.remove('active'));
        e.currentTarget.classList.add('active');
      },
    }, t[0].toUpperCase() + t.slice(1))));
  const scaleSeg = el('div', { class: 'seg' },
    ...[[0.9, 'Small'], [1, 'Normal'], [1.15, 'Large'], [1.3, 'Huge']].map(([v, label]) =>
      el('button', {
        class: Math.abs((S.prefs.fontScale || 1) - v) < 0.01 ? 'active' : '',
        onclick: e => {
          savePrefs({ fontScale: v });
          [...e.currentTarget.parentNode.children].forEach(c => c.classList.remove('active'));
          e.currentTarget.classList.add('active');
        },
      }, label)));
  pane.append(
    el('h4', { text: 'Appearance' }),
    el('p', { class: 'sp-note', text: 'Saved to your account, so it follows you to other devices.' }),
    el('div', { class: 'setting-row' }, el('div', { class: 'sr-text' }, el('strong', { text: 'Theme' })), themeSeg),
    el('div', { class: 'setting-row' }, el('div', { class: 'sr-text' }, el('strong', { text: 'Message text size' })), scaleSeg),
    toggleRow('Compact mode', 'Tighter spacing between messages.', S.prefs.compact, on => savePrefs({ compact: on })),
    toggleRow('Show avatars', 'Hide profile pictures in the message list.', S.prefs.showAvatars !== false, on => savePrefs({ showAvatars: on })),
    toggleRow('Reduce motion', 'Turn off animations.', S.prefs.reduceMotion, on => savePrefs({ reduceMotion: on })),
    toggleRow('Send with Enter', 'Off means Ctrl+Enter sends instead.', S.prefs.sendOnEnter !== false, on => savePrefs({ sendOnEnter: on })),
    toggleRow('Show member list', 'Open the member panel by default in groups.', S.prefs.showMemberList !== false, on => savePrefs({ showMemberList: on })));
}

function notificationsPane(pane) {
  const perm = ('Notification' in window) ? Notification.permission : 'unsupported';
  const status = el('p', {
    class: 'sp-note',
    text: S.nativePush ? 'Android app notifications: on' : `Browser permission: ${perm}`,
  });
  pane.append(
    el('h4', { text: 'Notifications' }),
    el('p', { class: 'sp-note', text: 'Per-conversation settings live in that conversation’s settings.' }),
    toggleRow('Message sounds', 'Play a soft tone for new messages.', S.prefs.sound, on => savePrefs({ sound: on })),
    toggleRow('Ring for incoming calls', 'Ring and vibrate when a friend calls you.',
      S.prefs.callRing !== false, on => savePrefs({ callRing: on })),
    toggleRow('Notifications on this device', 'Get a notification even when QUASAR is closed.',
      S.nativePush || S.prefs.desktopNotifications, async on => {
        if (on) {
          try {
            if (!S.nativePush) await enablePush();
            savePrefs({ desktopNotifications: true });
            status.textContent = S.nativePush
              ? 'On. QUASAR Android notifications are active on this device.'
              : pushSupported()
              ? 'On. This device is registered — you will get notifications with the app closed.'
              : 'On.';
            toast('Notifications on', 'ok');
          } catch (err) {
            savePrefs({ desktopNotifications: false });
            status.textContent = err.message;
            toast(err.message, 'err');
            throw err;
          }
        } else {
          if (S.nativePush) {
            await api('/api/push/fcm/unsubscribe', { method: 'POST', body: {} });
            S.nativePush = false;
            store.del('nativePush');
          }
          await disablePush();
          savePrefs({ desktopNotifications: false });
          status.textContent = 'Off on this device.';
        }
      }),
    status,
    el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;margin:4px 0 10px' },
      el('button', {
        class: 'btn-ghost',
        onclick: async e => {
          e.currentTarget.disabled = true;
          try {
            const res = await api('/api/push/test', { method: 'POST' });
            toast(res.sent ? 'Test sent — check your notifications.' : 'No registered device yet. Turn the toggle on first.',
              res.sent ? 'ok' : 'err');
          } catch (err) { toast(err.message, 'err'); }
          e.currentTarget.disabled = false;
        },
      }, 'Send a test notification')),
    el('p', { class: 'sp-note', text: 'You stay signed in for a year, and the timer resets whenever you use QUASAR — that is what keeps notifications working. On iPhone, add QUASAR to your Home Screen first.' }),
    el('div', { class: 'section-label', text: 'Muted conversations' }));
  const muted = S.rooms.filter(r => r.notify === 'none');
  if (!muted.length) pane.append(el('p', { class: 'empty-note', text: 'Nothing is muted.' }));
  for (const r of muted) {
    pane.append(el('div', { class: 'session-row' },
      el('div', { class: 'sr-main' }, el('strong', { text: r.name })),
      el('button', {
        class: 'btn-ghost',
        onclick: async () => {
          await api(`/api/rooms/${r.code}/notify`, { method: 'POST', body: { level: 'all' } });
          await actions.refreshRooms(); settingsDialog('notifications');
        },
      }, 'Unmute')));
  }
}

function privacyPane(pane) {
  pane.append(
    el('h4', { text: 'Privacy & safety' }),
    el('p', { class: 'sp-note', text: 'Blocking removes the friendship and stops private messages in both directions.' }),
    el('div', { class: 'section-label', text: `Blocked accounts — ${S.friends.blocked.length}` }));
  if (!S.friends.blocked.length) pane.append(el('p', { class: 'empty-note', text: 'You have not blocked anyone.' }));
  for (const b of S.friends.blocked) {
    pane.append(el('div', { class: 'session-row' },
      avatarNode(b, 'ci-avatar'),
      el('div', { class: 'sr-main' }, el('strong', { text: b.displayName }), el('span', { text: '@' + (b.usernameDisplay || b.username) })),
      el('button', {
        class: 'btn-ghost',
        onclick: async () => {
          try {
            await api('/api/friends/unblock', { method: 'POST', body: { userId: b.id } });
            S.friends = await api('/api/friends');
            window.dispatchEvent(new CustomEvent('quasar:friends'));
            settingsDialog('privacy');
          } catch (err) { toast(err.message, 'err'); }
        },
      }, 'Unblock')));
  }
  pane.append(el('div', { class: 'section-label', text: 'Data handling' }),
    el('p', { class: 'sp-note', text: 'Messages are stored in the site database. Passwords are hashed with scrypt and never stored in readable form. Session tokens are stored only as SHA-256 hashes.' }));
}

async function sessionsPane(pane) {
  const res = await api('/api/me/sessions');
  pane.append(el('h4', { text: 'Devices' }),
    el('p', { class: 'sp-note', text: 'Every signed-in browser. Revoking one signs it out immediately.' }));
  for (const s of res.sessions) {
    const ua = s.userAgent || 'Unknown device';
    const short = ua.length > 70 ? ua.slice(0, 67) + '…' : ua;
    pane.append(el('div', { class: 'session-row' },
      el('div', { class: 'sr-main' },
        el('strong', {}, short, s.current ? el('span', { class: 'badge-current', style: 'margin-left:6px', text: 'This device' }) : null),
        el('span', { text: `Last active ${relTime(s.lastUsed)} · signed in ${relTime(s.createdAt)}` })),
      s.current ? null : el('button', {
        class: 'btn-ghost',
        onclick: async () => {
          try {
            await api('/api/me/sessions/revoke', { method: 'POST', body: { id: s.id } });
            toast('Signed out', 'ok'); settingsDialog('sessions');
          } catch (err) { toast(err.message, 'err'); }
        },
      }, 'Revoke')));
  }
}

function dataPane(pane) {
  const msg = msgLine();
  const pw = el('input', { type: 'password', placeholder: 'Your password' });
  pane.append(
    el('h4', { text: 'Your data' }),
    el('p', { class: 'sp-note', text: 'Download everything attached to your account as JSON.' }),
    el('button', {
      class: 'btn-primary',
      onclick: async () => {
        try {
          const data = await api('/api/me/export');
          const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
          const a = el('a', { href: URL.createObjectURL(blob), download: `quasar-${S.user.username}.json` });
          document.body.append(a); a.click(); a.remove();
          toast('Export downloaded', 'ok');
        } catch (err) { toast(err.message, 'err'); }
      },
    }, 'Download my data'),
    el('div', { style: 'margin-top:24px;padding-top:18px;border-top:1px solid var(--border)' },
      el('h4', { text: 'Delete account' }),
      el('p', { class: 'sp-note', text: 'Your profile is removed and you are signed out everywhere. Messages you already sent stay in other people’s conversations, shown as “Deleted user”.' }),
      field('Confirm with your password', pw),
      el('button', {
        class: 'btn-danger',
        onclick: async () => {
          if (!confirm('Delete your account permanently? This cannot be undone.')) return;
          try {
            await api('/api/me/delete', { method: 'POST', body: { password: pw.value } });
            closeModal();
            window.dispatchEvent(new CustomEvent('quasar:signout'));
          } catch (err) { msg.className = 'modal-msg err'; msg.textContent = err.message; }
        },
      }, 'Delete my account'), msg));
}

/** Everything the computer version adds, in one place. */
function desktopPane(pane) {
  const wide = window.matchMedia('(min-width: 761px)').matches;
  const install = el('button', { class: 'btn-primary' }, 'Install QUASAR on this computer');
  const note = el('p', { class: 'sp-note' });
  let promptEvent = null;

  const setNote = text => { note.textContent = text; };
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); promptEvent = e; });
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

  install.onclick = async () => {
    if (standalone) { setNote('QUASAR is already installed and running as its own window.'); return; }
    if (promptEvent) {
      promptEvent.prompt();
      const choice = await promptEvent.userChoice.catch(() => null);
      promptEvent = null;
      setNote(choice?.outcome === 'accepted' ? 'Installed. Look for QUASAR in your apps.' : 'No problem — you can install it later.');
      return;
    }
    setNote('In Chrome or Edge, open the ⋮ menu and choose "Install page as app" (or the install icon in the address bar). On Safari for Mac: File → Add to Dock.');
  };

  pane.append(
    el('h4', { text: 'QUASAR on your computer' }),
    el('p', { class: 'sp-note', text: 'Same account, same chats, same friends. Everything on the phone is here too — plus a few things a computer does better.' }),
    el('div', { class: 'setting-row' },
      el('div', { class: 'sr-text' },
        el('strong', { text: 'Running as' }),
        el('span', { text: standalone ? 'Installed app window' : wide ? 'Desktop browser' : 'Phone-sized window' })),
      el('span', { class: 'pill', text: wide ? 'Desktop layout' : 'Compact layout' })),
    el('div', { class: 'desktop-actions' }, install), note,
    el('h4', { text: 'What the big screen gives you' }),
  );
  const rows = [
    ['Screen sharing', 'Share your whole screen, one window or a browser tab during a call.'],
    ['Members beside the chat', 'The member list sits next to the messages instead of covering them.'],
    ['Keyboard first', 'Ctrl/⌘ K to jump anywhere, Alt ↑/↓ to walk the chat list, Alt M to mute.'],
    ['Right-click anything', 'Message actions, copy, reply, pin — without opening a menu button.'],
    ['Notifications', 'Windows and macOS show them through the browser, even when QUASAR is closed.'],
  ];
  for (const [title, text] of rows) {
    pane.append(el('div', { class: 'setting-row' },
      el('div', { class: 'sr-text' }, el('strong', { text: title }), el('span', { text }))));
  }
  pane.append(el('p', {
    class: 'sp-note',
    text: 'Calls are peer-to-peer: your voice and your screen go straight to your friend, never through this site.',
  }));
  if (standalone) setNote('QUASAR is already installed and running as its own window.');
}

function shortcutsPane(pane) {
  const rows = [
    ['Ctrl / ⌘ + K', 'Quick switcher — jump to any chat or friend'],
    ['Ctrl / ⌘ + F', 'Search messages'],
    ['Enter', 'Send message'],
    ['Shift + Enter', 'New line'],
    ['↑ (empty box)', 'Edit your last message'],
    ['Esc', 'Close panel, cancel reply or edit'],
    ['Ctrl / ⌘ + B', 'Bold selection'],
    ['Ctrl / ⌘ + I', 'Italic selection'],
    ['Ctrl / ⌘ + E', 'Inline code'],
    ['Ctrl / ⌘ + Shift + X', 'Spoiler'],
    ['Right-click a message', 'Message actions'],
    ['Alt + ↑ / ↓', 'Previous / next conversation'],
    ['Alt + M', 'Mute or unmute your microphone in a call'],
    ['Alt + D', 'Deafen — mute the call and yourself'],
    ['Alt + S', 'Start or stop sharing your screen'],
    ['Alt + Q', 'Leave the call'],
    ['Double-click a message', 'React with ✅'],
  ];
  pane.append(el('h4', { text: 'Keyboard shortcuts' }), el('p', { class: 'sp-note', text: 'Markdown: **bold**, *italic*, __underline__, ~~strike~~, ||spoiler||, `code`, ```block```, > quote, # heading, - list.' }));
  for (const [keys, what] of rows) {
    pane.append(el('div', { class: 'setting-row' },
      el('div', { class: 'sr-text' }, el('strong', { text: what })),
      el('kbd', { text: keys })));
  }
}
