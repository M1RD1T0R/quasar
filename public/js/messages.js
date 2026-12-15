import {
  S, $, el, esc, api, toast, ping, clockTime, fullTime, dayKey, dayLabel,
  fileSize, avatarNode, paintAvatar, contextMenu, isScrolledNearBottom, memberById, messageTime, ownerTag, staffTag,
  emojiCatalogue, emojiImage, guardEmojiImages, NITRO,
} from './core.js?v=3.5.14';
import { actions } from './actions.js?v=3.5.14';
import { openEmojiPicker, QUICK } from './emoji.js?v=3.5.14';
import { audioPlayerNode } from './audio-player.js?v=3.5.14';

const GROUP_WINDOW_MS = 5 * 60_000;

/* ── attachment rendering ────────────────────────────────────────────── */

function attachmentNode(att, voiceMessage = false) {
  if (att.mime?.startsWith('image/')) {
    const img = el('img', { src: att.url, alt: att.filename, loading: 'lazy' });
    if (att.width && att.height) {
      const ratio = Math.min(1, 400 / att.width, 320 / att.height);
      img.style.width = Math.round(att.width * ratio) + 'px';
    }
    const box = el('div', {
      class: 'att-image', role: 'button', tabindex: '0', 'aria-label': 'Open image ' + att.filename,
      onclick: () => openLightbox(att),
      onkeydown: e => { if (e.key === 'Enter') openLightbox(att); },
    }, img);
    return box;
  }
  if (att.mime?.startsWith('video/')) {
    return el('div', { class: 'att-video' },
      el('video', { src: att.url, controls: true, preload: 'metadata' }));
  }
  if (att.mime?.startsWith('audio/')) {
    const player = audioPlayerNode(att.url, voiceMessage ? 'Play voice message' : 'Play audio');
    if (!voiceMessage) return el('div', { class: 'att-audio' }, player);
    return el('div', { class: 'att-audio voice-message' },
      el('div', { class: 'voice-message-head' },
        el('span', { class: 'voice-message-icon', text: '🎙' }),
        el('div', { class: 'voice-message-copy' },
          el('strong', { text: 'Voice message' }),
          el('span', { text: 'Tap the play button to listen' }))),
      player);
  }
  const icon = att.mime === 'application/pdf' ? 'PDF'
    : att.mime?.startsWith('text/') ? 'TXT'
    : att.mime === 'application/vnd.android.package-archive' ? 'APK'
    : att.mime?.includes('zip') ? 'ZIP' : 'FILE';
  return el('a', { class: 'att-file', href: att.url, download: att.filename, target: '_blank', rel: 'noopener' },
    el('div', { class: 'att-icon', text: icon }),
    el('div', { class: 'att-meta' },
      el('div', { class: 'att-name', text: att.filename }),
      el('div', { class: 'att-size', text: fileSize(att.size) })));
}

export function openLightbox(att) {
  const box = $('#lightbox');
  box.textContent = '';
  box.append(
    el('button', { class: 'lightbox-close', 'aria-label': 'Close', onclick: closeLightbox }, '✕'),
    el('img', { src: att.url, alt: att.filename }),
    el('a', { class: 'lightbox-dl', href: att.url, download: att.filename }, 'Download ' + att.filename),
  );
  box.classList.remove('hidden');
  box.onclick = e => { if (e.target === box) closeLightbox(); };
}
export function closeLightbox() { $('#lightbox').classList.add('hidden'); }

/** True when a rendered message is nothing but emoji (with jumbo rendering preserved). */
function isEmojiOnly(bodyNode) {
  const text = (bodyNode.textContent || '').trim();
  if (!text) return false;
  const blocks = [...bodyNode.children];
  if (blocks.length > 1) return false;
  if (blocks.length === 1 && !['P', 'SPAN'].includes(blocks[0].tagName)) return false;
  const scope = blocks.length ? blocks[0] : bodyNode;
  if (scope.querySelector('a,code,pre,blockquote,strong,em,del,.mention,.spoiler')) return false;
  const imgs = scope.querySelectorAll('img.custom-emoji').length;
  const bare = text.replace(/\p{Extended_Pictographic}|\uFE0F|\u200D|[\u{1F3FB}-\u{1F3FF}]|[\u{1F1E6}-\u{1F1FF}]|\u20E3|[\u2640\u2642\u2695\u2696\u2708\u2764\u2b50\u2049\u203C]/gu, '').trim();
  if (bare.length) return false;
  const count = imgs + [...text].filter(ch => /\p{Extended_Pictographic}/u.test(ch)).length;
  return count > 0 && count <= 27;
}

/* ── reactions ───────────────────────────────────────────────────────── */

function emojiDisplay(key) {
  // Custom emoji are stored as "name:key".
  if (key.includes(':')) {
    const [name] = key.split(':');
    const found = (S.allEmoji || []).find(e => e.name === name)
      || (S.emoji || []).find(e => e.name === name);
    if (found) return emojiImage(found);
    return el('span', { text: ':' + name + ':' });
  }
  return el('span', { text: key });
}

export function paintReactions(container, m) {
  container.textContent = '';
  const entries = Object.entries(m.reactions || {});
  for (const [key, users] of entries) {
    if (!users.length) continue;
    const mine = users.includes(String(S.user.id));
    const names = users.map(id => memberById(id)?.displayName || 'Someone').join(', ');
    container.append(el('button', {
      class: 'reaction' + (mine ? ' mine' : ''),
      title: `${names} reacted with ${key.includes(':') ? key.split(':')[0] : key}`,
      onclick: () => toggleReaction(m.id, key),
    }, emojiDisplay(key), el('span', { class: 'count', text: String(users.length) })));
  }
  if (S.permissions.react) {
    container.append(el('button', {
      class: 'reaction-add', title: 'Add reaction', 'data-emoji-anchor': '1',
      onclick: e => openEmojiPicker(e.currentTarget, char => toggleReaction(m.id, char)),
    }, '+'));
  }
}

export async function toggleReaction(messageId, emoji) {
  if (!S.permissions.react) return;
  try {
    const res = await api(`/api/rooms/${S.code}/react`, { method: 'POST', body: { messageId, emoji } });
    const m = S.messages.find(x => x.id === messageId) || S.threadMessages.find(x => x.id === messageId);
    if (m) {
      m.reactions = res.reactions;
      const node = document.querySelector(`[data-msg-id="${messageId}"] .reactions`);
      if (node) paintReactions(node, m);
    }
  } catch (err) { toast(err.message, 'err'); }
}

/** Double-tap / double-click: drop a checkmark on the message with a quick success pop. */
const QUICK_REACTION = String.fromCodePoint(0x2705);   // ✅
const lastTapByMsg = new Map();
const lastReactByMsg = new Map();

function quickReact(row, m) {
  // A double-tap fires BOTH the two-click path and the browser's dblclick, so
  // without this guard the reaction would be added and instantly removed.
  const key = String(m.id);
  const now = Date.now();
  if (now - (lastReactByMsg.get(key) || 0) < 700) return;
  lastReactByMsg.set(key, now);
  if (lastReactByMsg.size > 200) lastReactByMsg.clear();
  const pop = el('div', { class: 'dt-pop', text: QUICK_REACTION });
  row.append(pop);
  setTimeout(() => pop.remove(), 650);
  const users = (m.reactions || {})[QUICK_REACTION] || [];
  const mine = users.map(String).includes(String(S.user.id));
  if (!mine) toggleReaction(m.id, QUICK_REACTION);
}

/* ── polls ───────────────────────────────────────────────────────────── */

function pollNode(m) {
  const poll = m.meta?.poll;
  if (!poll) return null;
  const tally = S.polls[m.id] || { counts: {}, voters: {}, total: 0 };
  const closed = poll.closesAt && Date.now() > poll.closesAt;
  const total = tally.total || 0;
  const card = el('div', { class: 'poll-card' }, el('div', { class: 'poll-q', text: poll.question }));

  poll.options.forEach((label, i) => {
    const count = tally.counts[i] || 0;
    const pct = total ? Math.round((count / total) * 100) : 0;
    const voters = tally.voters[i] || [];
    const voted = voters.some(v => String(v?.id ?? v) === String(S.user.id));
    const btn = el('button', {
      class: 'poll-opt' + (voted ? ' voted' : ''),
      disabled: closed,
      onclick: () => vote(m.id, i),
    },
      el('span', { class: 'poll-fill', style: `width:${pct}%` }),
      el('span', { class: 'poll-label', text: (voted ? '✓ ' : '') + label }),
      el('span', { class: 'poll-pct', text: `${pct}% (${count})` }));
    card.append(btn);
  });
  card.append(el('div', { class: 'poll-foot' },
    el('span', {
      text: `${total} vote${total === 1 ? '' : 's'} · ${poll.multiple ? 'multiple choice' : 'single choice'}`
        + (closed ? ' · closed' : poll.closesAt ? ` · closes ${fullTime(poll.closesAt)}` : ''),
    }),
    el('button', {
      class: 'poll-votes-btn',
      onclick: () => showPollVotes(m, S.polls[m.id] || tally),
    }, 'View Votes')));
  return card;
}

async function showPollVotes(m, tally) {
  const { modal } = await import('./modals.js?v=3.5.14');
  const body = el('div', { class: 'poll-votes' });
  (m.meta?.poll?.options || []).forEach((label, i) => {
    const voters = tally.voters?.[i] || [];
    body.append(el('div', { class: 'poll-vote-group' },
      el('div', { class: 'poll-vote-option' },
        el('strong', { text: label }),
        el('span', { text: `${voters.length} vote${voters.length === 1 ? '' : 's'}` })),
      voters.length
        ? el('div', { class: 'poll-voter-list' }, voters.map(v => el('div', { class: 'poll-voter' },
          el('span', { class: 'poll-voter-name', text: v.displayName || v.usernameDisplay || v.username || 'Someone' }),
          el('span', { class: 'poll-voter-handle', text: '@' + (v.usernameDisplay || v.username || 'unknown') }))))
        : el('p', { class: 'empty-note', text: 'No votes yet.' })));
  });
  modal({ title: 'Poll votes', subtitle: 'Every username that voted for each option.', body, wide: false });
}

async function vote(messageId, option) {
  try {
    const res = await api(`/api/messages/${messageId}/vote`, { method: 'POST', body: { option } });
    S.polls[messageId] = res.tally;
    const m = S.messages.find(x => x.id === messageId);
    const holder = document.querySelector(`[data-msg-id="${messageId}"] .poll-holder`);
    if (m && holder) { holder.textContent = ''; holder.append(pollNode(m)); }
  } catch (err) { toast(err.message, 'err'); }
}

/* ── message toolbar ─────────────────────────────────────────────────── */

function toolIcon(name) {
  const paths = {
    reaction: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 14.2c.9 1.2 2 1.8 3.5 1.8s2.6-.6 3.5-1.8"/><path d="M9 9.5h.01M15 9.5h.01"/>',
    reply: '<path d="M9 7 4 12l5 5"/><path d="M5 12h8a6 6 0 0 1 6 6"/>',
    thread: '<path d="M5 5h14v10H9l-4 4z"/><path d="M8 9h8M8 12h5"/>',
    bookmark: '<path d="M7 4h10v16l-5-3-5 3z"/>',
    pin: '<path d="m9 4 6 6M14 3l7 7-4 1-3 4-1 4-2-2-2-2 4-1 4-3z"/>',
    edit: '<path d="m4 16-.8 4 4-.8L18.5 7.9a2.8 2.8 0 0 0-4-4z"/><path d="m13.5 5.5 5 5"/>',
    more: '<path d="M5 12h.01M12 12h.01M19 12h.01"/>',
    trash: '<path d="M5 7h14M10 11v6M14 11v6M8 7l1-3h6l1 3M7 7l1 14h8l1-14"/>',
  };
  return el('span', {
    class: 'msg-tool-icon',
    html: `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[name] || paths.more}</svg>`,
  });
}

function toolButton(title, icon, onclick, className = '') {
  return el('button', { class: className, title, 'aria-label': title, onclick }, toolIcon(icon));
}

function hideMessageTools() {
  document.querySelectorAll('.msg.show-tools').forEach(node => node.classList.remove('show-tools'));
}

document.addEventListener('pointerdown', e => {
  if (e.pointerType && e.pointerType !== 'mouse') document.documentElement.dataset.touch = 'true';
  if (!e.target.closest?.('.msg-tools')) hideMessageTools();
}, true);
document.addEventListener('scroll', hideMessageTools, true);

function toolbar(m) {
  const mine = String(m.userId) === String(S.user.id);
  const canManage = S.permissions.manageMessages;
  const tools = el('div', { class: 'msg-tools' });

  if (S.permissions.react) tools.append(toolButton('Add reaction', 'reaction', e => openEmojiPicker(e.currentTarget, char => toggleReaction(m.id, char))));
  if (S.permissions.send) tools.append(toolButton('Reply', 'reply', () => actions.reply(m)));
  if (!m.threadId && S.permissions.thread) {
    tools.append(toolButton('Create thread', 'thread', () => actions.openThread(m)));
  }
  tools.append(toolButton(m.bookmarked ? 'Remove from saved' : 'Save message', 'bookmark', () => toggleBookmark(m)));
  if (mine && m.kind !== 'poll' && m.kind !== 'voice') {
    tools.append(toolButton('Edit', 'edit', () => actions.edit(m)));
  }
  if (S.permissions.pin) {
    tools.append(toolButton(m.pinned ? 'Unpin' : 'Pin', 'pin', () => togglePin(m)));
  }
  tools.append(toolButton('More', 'more', e => messageMenu(e, m)));
  if (mine || canManage) {
    tools.append(toolButton('Delete', 'trash', () => deleteMessage(m), 'danger'));
  }
  return tools;
}

function messageMenu(e, m) {
  const r = e.currentTarget.getBoundingClientRect();
  const mine = String(m.userId) === String(S.user.id);
  const items = [
    { label: 'Copy text', icon: '📋', action: () => copyText(m.body) },
    { label: 'Copy message link', icon: '🔗', action: () => copyText(`${location.origin}/#/r/${S.code}?m=${m.id}`) },
    { label: 'Copy message ID', icon: '#', action: () => copyText(m.id) },
    { sep: true },
    ...(S.permissions.pin ? [{ label: m.pinned ? 'Unpin message' : 'Pin message', icon: '📌', action: () => togglePin(m) }] : []),
    { label: m.bookmarked ? 'Remove from saved' : 'Save message', icon: '★', action: () => toggleBookmark(m) },
  ];
  if (!m.threadId && S.permissions.thread) items.push({ label: 'Create thread', icon: '🧵', action: () => actions.openThread(m) });
  if (m.editedAt) items.push({ label: 'View edit history', icon: '🕘', action: () => showEdits(m) });
  items.push({ sep: true });
  items.push({ label: 'View profile', icon: '👤', action: () => actions.openProfile(m.username) });
  if (mine && m.kind !== 'poll' && m.kind !== 'voice') items.push({ label: 'Edit message', icon: '✎', action: () => actions.edit(m) });
  if (mine || S.permissions.manageMessages) {
    items.push({ sep: true }, { label: 'Delete message', icon: '🗑', danger: true, action: () => deleteMessage(m) });
  }
  contextMenu(r.left, r.bottom + 4, items);
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied', 'ok'); }
  catch { toast('Could not copy', 'err'); }
}

async function togglePin(m) {
  try {
    const res = await api(`/api/messages/${m.id}/pin`, { method: 'POST', body: { on: !m.pinned } });
    m.pinned = res.pinned;
    toast(res.pinned ? 'Message pinned' : 'Message unpinned', 'ok');
    actions.syncState();
  } catch (err) { toast(err.message, 'err'); }
}

async function toggleBookmark(m) {
  try {
    const res = await api(`/api/messages/${m.id}/bookmark`, { method: 'POST' });
    m.bookmarked = res.bookmarked;
    toast(res.bookmarked ? 'Saved' : 'Removed from saved', 'ok');
    const btn = document.querySelector(`[data-msg-id="${m.id}"] .msg-tools button[title*="aved"]`);
    if (btn) btn.textContent = res.bookmarked ? '★' : '☆';
  } catch (err) { toast(err.message, 'err'); }
}

async function deleteMessage(m) {
  if (!confirm('Delete this message?')) return;
  try {
    await api(`/api/messages/${m.id}/delete`, { method: 'POST' });
    m.deleted = true; m.body = ''; m.html = ''; m.attachments = [];
    const node = document.querySelector(`[data-msg-id="${m.id}"]`);
    if (node) node.replaceWith(messageNode(m, null));
  } catch (err) { toast(err.message, 'err'); }
}

async function showEdits(m) {
  try {
    const res = await api(`/api/messages/${m.id}/history`);
    const { modal } = await import('./modals.js');
    const body = el('div', {});
    if (!res.edits.length) body.append(el('p', { class: 'empty-note', text: 'No earlier versions.' }));
    for (const edit of res.edits) {
      body.append(el('div', { class: 'pin-card' },
        el('div', { class: 'rc-head' }, el('span', { class: 'rc-time', text: fullTime(edit.ts) })),
        el('div', { class: 'rc-body', text: edit.body })));
    }
    modal({ title: 'Edit history', body, wide: false });
  } catch (err) { toast(err.message, 'err'); }
}

/* ── one message ─────────────────────────────────────────────────────── */

export function messageNode(m, prev) {
  if (m.kind === 'system') {
    return el('div', { class: 'system-msg', dataset: { msgId: m.id }, text: m.body });
  }
  const mine = String(m.userId) === String(S.user.id);
  const grouped = prev
    && prev.userId === m.userId
    && !prev.deleted
    && m.ts - prev.ts < GROUP_WINDOW_MS
    && !m.replyTo
    && dayKey(prev.ts) === dayKey(m.ts)
    && prev.kind !== 'system';

  const mentioned = !mine && (m.mentionEveryone || (m.mentions || []).includes(String(S.user.id)));
  const voiceMessage = m.kind === 'voice' || m.meta?.voiceMessage === true;
  const row = el('div', {
    class: 'msg' + (grouped ? ' grouped' : '') + (mentioned ? ' mentioned' : '') + (voiceMessage ? ' voice-message-row' : ''),
    dataset: { msgId: m.id, userId: m.userId },
  });

  if (grouped) {
    row.append(el('div', { class: 'msg-gutter', text: clockTime(m.ts) }));
  } else {
    const av = avatarNode({ emoji: m.emoji, color: m.color, avatar: m.avatar }, 'msg-avatar');
    av.addEventListener('click', () => actions.openProfile(m.username));
    row.append(av);
  }

  const main = el('div', { class: 'msg-main' });

  if (!grouped) {
    const head = el('div', { class: 'msg-head' },
      el('span', {
        class: 'msg-author', style: `color:${m.color}`, text: m.displayName,
        onclick: () => actions.openProfile(m.username),
      }));
    // The site badge outranks the room badge; showing both would read "OWNER Owner".
    if (m.isOwner) head.append(ownerTag());
    else if (m.isStaff) head.append(staffTag());
    else if (m.role === 'owner') head.append(el('span', { class: 'role-tag owner', text: 'Owner' }));
    else if (m.role === 'admin') head.append(el('span', { class: 'role-tag', text: 'Admin' }));
    head.append(el('span', { class: 'msg-time', title: fullTime(m.ts), text: messageTime(m.ts) }));
    main.append(head);
  }

  if (m.replyTo) {
    const rq = el('div', {
      class: 'reply-quote', role: 'button', tabindex: '0',
      onclick: () => actions.jumpTo(m.replyTo.id),
    },
      el('span', { class: 'rq-avatar', style: 'background:var(--bg-active)', text: m.replyTo.emoji || '🙂' }),
      el('span', { class: 'rq-name', text: m.replyTo.displayName || 'Someone' }),
      el('span', { class: 'rq-text', text: m.replyTo.deleted ? 'Message deleted'
        : (m.replyTo.body || (m.replyTo.hasAttachment ? 'Sent an attachment' : 'Click to see message')) }));
    main.append(rq);
  }

  if (m.deleted) {
    main.append(el('div', { class: 'msg-deleted', text: 'Message deleted' }));
  } else {
    if (m.html || m.body) {
      // `html` is produced by the server's escaping markdown renderer.
      const bodyNode = el('div', { class: 'msg-body' });
      if (m.html) { bodyNode.innerHTML = m.html; guardEmojiImages(bodyNode); }
      else bodyNode.textContent = m.body;
      // BOOST: an emoji-only message uses the oversized emoji treatment.
      if (m.html && NITRO.enabled && isEmojiOnly(bodyNode)) bodyNode.classList.add('jumbo-emoji');
      main.append(bodyNode);
    }
    if (m.editedAt) {
      const mark = el('span', { class: 'edited-mark', title: 'Edited ' + fullTime(m.editedAt), text: '(edited)' });
      mark.addEventListener('click', () => showEdits(m));
      // Put it inside the final block so it stays on the same line as the text.
      const body = main.querySelector('.msg-body');
      const blocks = body ? [...body.children] : [];
      const target = blocks.length ? blocks[blocks.length - 1] : body;
      if (target && !['PRE', 'UL', 'OL', 'BLOCKQUOTE'].includes(target.tagName)) target.append(' ', mark);
      else if (body) body.append(mark);
      else main.append(mark);
    }
    if (m.attachments?.length) {
      main.append(el('div', { class: 'attachments' }, m.attachments.map(att => attachmentNode(att, voiceMessage))));
    }
    if (m.kind === 'poll') {
      main.append(el('div', { class: 'poll-holder' }, pollNode(m)));
    }
    if (m.replyCount > 0 && !m.threadId) {
      main.append(el('button', {
        class: 'thread-link',
        onclick: () => actions.openThread(m),
      }, '🧵 ', `${m.replyCount} thread repl${m.replyCount === 1 ? 'y' : 'ies'}`, ' · View'));
    }
  }

  if (!m.deleted) {
    const reactions = el('div', { class: 'reactions' });
    paintReactions(reactions, m);
    main.append(reactions);
    row.append(main, toolbar(m));
  } else {
    row.append(main);
  }

  // Touch devices: press and hold a message to reveal its toolbar, double-tap to react.
  // A left-to-right swipe is a separate, deliberate gesture for replying.
  // The timestamp lives outside the node: a live update can re-render the row
  // between the two taps, and a per-node variable would forget the first one.
  let holdTimer = null;
  let gesture = null;
  let suppressClickUntil = 0;
  const clearHold = () => {
    clearTimeout(holdTimer);
    holdTimer = null;
  };
  const revealTools = () => {
    suppressClickUntil = Date.now() + 700;
    hideMessageTools();
    row.classList.add('show-tools');
    try { navigator.vibrate?.(18); } catch { /* ignore */ }
  };
  const stopGesture = () => {
    if (!gesture) return;
    clearHold();
    window.removeEventListener('pointermove', moveGesture);
    window.removeEventListener('pointerup', stopGesture);
    window.removeEventListener('pointercancel', stopGesture);
    gesture = null;
  };
  const moveGesture = e => {
    if (!gesture || e.pointerId !== gesture.id) return;
    const dx = e.clientX - gesture.x;
    const dy = e.clientY - gesture.y;
    if (!gesture.moved && Math.hypot(dx, dy) > 10) {
      gesture.moved = true;
      clearHold();
    }
    if (!gesture.triggered && gesture.moved && S.permissions.send
        && dx > 54 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      gesture.triggered = true;
      suppressClickUntil = Date.now() + 900;
      row.classList.add('swipe-reply');
      setTimeout(() => row.classList.remove('swipe-reply'), 260);
      try { navigator.vibrate?.(18); } catch { /* ignore */ }
      e.preventDefault();
      actions.reply(m);
    }
  };
  row.addEventListener('pointerdown', e => {
    if (m.deleted || e.button > 0 || e.pointerType === 'mouse'
        || e.target.closest('button, a, input, textarea, select, audio, video, .spoiler, .mention, .reaction')) return;
    gesture = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, triggered: false };
    clearHold();
    holdTimer = setTimeout(() => {
      if (gesture && !gesture.moved) revealTools();
    }, 420);
    window.addEventListener('pointermove', moveGesture, { passive: false });
    window.addEventListener('pointerup', stopGesture);
    window.addEventListener('pointercancel', stopGesture);
  });
  row.addEventListener('click', e => {
    if (e.target.closest('button, a, .spoiler, .mention, .reaction')) return;
    if (Date.now() < suppressClickUntil) {
      suppressClickUntil = 0;
      return;
    }
    const now = Date.now();
    const key = String(m.id);
    if (S.permissions.react && !m.deleted && now - (lastTapByMsg.get(key) || 0) < 420) {
      lastTapByMsg.delete(key);
      quickReact(row, m);
      return;
    }
    lastTapByMsg.set(key, now);
  });
  // Desktop: double-click does the same thing.
  row.addEventListener('dblclick', e => {
    if (m.deleted || !S.permissions.react || e.target.closest('button, a, .spoiler, .mention, .reaction')) return;
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    quickReact(row, m);
  });
  row.addEventListener('contextmenu', e => {
    if (m.deleted) return;
    if (window.matchMedia('(hover: none)').matches) {
      e.preventDefault();
      return;
    }
    e.preventDefault();
    contextMenu(e.clientX, e.clientY, [
      ...(S.permissions.send ? [{ label: 'Reply', icon: '↩', action: () => actions.reply(m) }] : []),
      ...(S.permissions.react ? [{ label: 'Add reaction', icon: '☺', action: () => openEmojiPicker(row, c => toggleReaction(m.id, c)) }] : []),
      { label: 'Copy text', icon: '📋', action: () => copyText(m.body) },
      { label: 'Copy link', icon: '🔗', action: () => copyText(`${location.origin}/#/r/${S.code}?m=${m.id}`) },
      { sep: true },
      { label: m.bookmarked ? 'Remove from saved' : 'Save message', icon: '★', action: () => toggleBookmark(m) },
      { label: 'View profile', icon: '👤', action: () => actions.openProfile(m.username) },
      ...(String(m.userId) === String(S.user.id) && m.kind !== 'poll' && m.kind !== 'voice'
        ? [{ label: 'Edit', icon: '✎', action: () => actions.edit(m) }] : []),
      ...((String(m.userId) === String(S.user.id) || S.permissions.manageMessages)
        ? [{ sep: true }, { label: 'Delete', icon: '🗑', danger: true, action: () => deleteMessage(m) }] : []),
    ]);
  });
  return row;
}

/* ── stream rendering ────────────────────────────────────────────────── */

export function renderStream(messages, container, { unreadAt = null } = {}) {
  container.textContent = '';
  let lastDay = null;
  let prev = null;
  let markerPlaced = false;
  for (const m of messages) {
    const key = dayKey(m.ts);
    if (key !== lastDay) {
      container.append(el('div', { class: 'day-divider' }, el('span', { text: dayLabel(m.ts) })));
      lastDay = key;
      prev = null;
    }
    if (unreadAt != null && !markerPlaced && m.seq > unreadAt
        && String(m.userId) !== String(S.user.id)) {
      container.append(el('div', { class: 'unread-divider' }, el('span', { text: 'New messages' })));
      markerPlaced = true;
      prev = null;
    }
    container.append(messageNode(m, prev));
    prev = m;
  }
}

export function appendMessage(m, { force = false } = {}) {
  const container = $('#messages');
  const stream = $('#stream');
  const existing = S.messages.find(x => String(x.id) === String(m.id));
  if (existing) {
    replaceMessage(m);
    return;
  }
  if (container.querySelector(`[data-msg-id="${m.id}"]`)) return;
  const nearBottom = isScrolledNearBottom(stream);
  const list = S.messages;
  const prev = list.length ? list[list.length - 1] : null;

  if (!prev || dayKey(prev.ts) !== dayKey(m.ts)) {
    container.append(el('div', { class: 'day-divider' }, el('span', { text: dayLabel(m.ts) })));
  }
  const sameGroup = prev && prev.userId === m.userId && m.ts - prev.ts < GROUP_WINDOW_MS
    && !m.replyTo && dayKey(prev.ts) === dayKey(m.ts);
  container.append(messageNode(m, sameGroup ? prev : null));
  list.push(m);

  if (nearBottom || force || String(m.userId) === String(S.user.id)) {
    stream.scrollTop = stream.scrollHeight;
    $('#jumpBottom').classList.add('hidden');
  } else {
    const btn = $('#jumpBottom');
    btn.classList.remove('hidden');
    const n = Number(btn.dataset.count || 0) + 1;
    btn.dataset.count = String(n);
    $('#jumpCount').textContent = n > 1 ? `${n} new` : '';
  }
}

export function replaceMessage(m) {
  const node = document.querySelector(`[data-msg-id="${m.id}"]`);
  const idx = S.messages.findIndex(x => x.id === m.id);
  const prev = idx > 0 ? S.messages[idx - 1] : null;
  if (idx >= 0) S.messages[idx] = m;
  if (node) {
    const sameGroup = prev && prev.userId === m.userId && m.ts - prev.ts < GROUP_WINDOW_MS
      && !m.replyTo && dayKey(prev.ts) === dayKey(m.ts);
    node.replaceWith(messageNode(m, sameGroup ? prev : null));
  }
}

export function markDeleted(id) {
  const m = S.messages.find(x => x.id === id);
  if (!m) return;
  m.deleted = true; m.body = ''; m.html = ''; m.attachments = [];
  replaceMessage(m);
}

/* Delegated handling for server-rendered inline elements. */
document.addEventListener('click', e => {
  const spoiler = e.target.closest('.spoiler');
  if (spoiler) { spoiler.classList.toggle('revealed'); return; }
  const mention = e.target.closest('.mention[data-username]');
  if (mention) { actions.openProfile(mention.dataset.username); }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.classList?.contains('spoiler')) {
    e.target.classList.toggle('revealed');
  }
});
