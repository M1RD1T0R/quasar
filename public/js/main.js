import {
  S, $, $$, el, api, ApiError, toast, store, ping, applyPrefs, savePrefs, hashCode,
  paintAvatar, avatarNode, PALETTE, isScrolledNearBottom, debounce, fullTime, contextMenu,
  hideContextMenu, memberByUsername, uploadBlob, normalizeUploadMime, loadNitro, refreshEmoji, emojiCatalogue, NITRO, mb,
  refreshPush, registerFcmToken,
} from './core.js?v=3.5.17';
import { actions } from './actions.js?v=3.5.17';
import { ALL, QUICK, openEmojiPicker, closeEmojiPicker, searchEmoji, rememberEmoji } from './emoji.js?v=3.5.17';
import {
  startRealtime, watchRoom, connectInbox, closeInbox, stopRealtime, sendWatch, startPolling,
  resumeRealtime, pauseRealtime, hasLiveInbox,
} from './realtime.js?v=3.5.17';
import {
  renderStream, appendMessage, replaceMessage, markDeleted, paintReactions, closeLightbox,
} from './messages.js?v=3.5.17';
import {
  renderChatList, renderMeBar, renderFriendsView, renderSavedView, renderMembersPanel,
  renderThreadsPanel, renderPinsPanel, renderSearchPanel, openThreadPanel, closeRightPanel,
  renderHome,
} from './panels.js?v=3.5.17';
import {
  modal, closeModal, newRoomDialog, joinRoomDialog, newDmDialog, inviteDialog, pollDialog,
  statusDialog, profileDialog, roomSettingsDialog, settingsDialog, notificationsWelcome, channelDialog, showBoostUnlock,
} from './modals.js?v=3.5.17';
import {
  startCall, handleCallEvent, callHotkeys, inCall, hangUp,
  openIncomingPushCall, acceptPushCall,
} from './calls.js?v=3.5.17';
import {
  mountVoicePanel, leaveVoiceChannel, handleVoiceEvent, voiceIsActive,
} from './voice.js?v=3.5.17';
import {
  initVoiceMessages, updateVoiceMessages, resetVoiceMessages,
} from './voice-messages.js?v=3.5.17';

const ANDROID_PACKAGE_ID = 'app.netlify.quasar_chats.twa';
const MIN_ANDROID_VERSION = '3.5.0';
const OFFICIAL_GROUP_CODE = 'void-comet-33';

function versionAtLeast(current, required) {
  const parse = value => String(value).split(/[.-]/).map(part => /^\d+$/.test(part) ? Number(part) : 0);
  const a = parse(current);
  const b = parse(required);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const left = a[i] || 0;
    const right = b[i] || 0;
    if (left > right) return true;
    if (left < right) return false;
  }
  return true;
}

async function warnIfOldAndroidApp() {
  if (typeof navigator.getInstalledRelatedApps !== 'function') return;
  try {
    const apps = await navigator.getInstalledRelatedApps();
    const installed = apps.find(app => app.platform === 'play' && app.id === ANDROID_PACKAGE_ID);
    if (!installed?.version || versionAtLeast(installed.version, MIN_ANDROID_VERSION)) return;
    let dialog;
    const continueButton = el('button', {
      class: 'btn-primary',
      onclick: () => dialog.close(),
    }, 'Continue for now');
    dialog = modal({
      title: 'QUASAR app update recommended',
      subtitle: `Installed version ${installed.version}`,
      body: el('div', {},
        el('p', {
          text: `A newer QUASAR app is available. Install version ${MIN_ANDROID_VERSION} or newer to keep calls and notifications working their best.`,
        }),
        el('p', {
          class: 'sp-note',
          text: 'Download the newest app-release-signed.apk from the latest GitHub Actions Android build. This version keeps working until you update.',
        })),
      footer: continueButton,
    });
  } catch {}
}

/* ── view switching ──────────────────────────────────────────────────── */

function showView(name) {
  S.view = name;
  document.body.classList.toggle('chat-open', name === 'chat');
  for (const v of ['Chat', 'Friends', 'Saved', 'Empty']) {
    $('#view' + v).classList.toggle('hidden', v.toLowerCase() !== name);
  }
  $('#sideFriends').classList.toggle('active', name === 'friends');
  $('#sideSaved').classList.toggle('active', name === 'saved');
  $('#railFriends').classList.toggle('active', name === 'friends');
  $('#railBookmarks').classList.toggle('active', name === 'saved');
  $('#railHome').classList.toggle('active', name === 'empty');
  if (name !== 'chat') { closeRightPanel(); renderChatList(); }
  if (name === 'empty') renderHome();
  $('#sidebar').classList.remove('open');
}

function goHome({ clearHash = true } = {}) {
  S.code = null;
  if (clearHash) history.replaceState({}, '', location.pathname + location.search);
  showView('empty');
}

/* ── auth screen ─────────────────────────────────────────────────────── */

let authMode = 'login';
let pickEmoji = String.fromCodePoint(0x1f680);
let pickColor = PALETTE[0];

function initAuth() {
  const emojis = ['1f680', '1f30c', '2b50', '1f31f', '1f6f0', '1f319', '1f52e', '1f984', '1f409', '1f98a', '1f43c', '1f989'];
  const row = $('#authEmojis');
  row.textContent = '';
  for (const hex of emojis) {
    const char = String.fromCodePoint(parseInt(hex, 16));
    const b = el('button', {
      type: 'button', class: 'emoji-pick' + (char === pickEmoji ? ' active' : ''),
      onclick: () => { pickEmoji = char; $$('.emoji-pick', row).forEach(x => x.classList.remove('active')); b.classList.add('active'); paintAuthAvatar(); },
    }, char);
    row.append(b);
  }
  const sw = $('#authColors');
  sw.textContent = '';
  for (const c of PALETTE) {
    const b = el('button', {
      type: 'button', class: 'swatch' + (c === pickColor ? ' active' : ''), style: `background:${c}`, 'aria-label': 'Colour',
      onclick: () => { pickColor = c; $$('.swatch', sw).forEach(x => x.classList.remove('active')); b.classList.add('active'); paintAuthAvatar(); },
    });
    sw.append(b);
  }
  paintAuthAvatar();

  const setMode = mode => {
    authMode = mode;
    $('#tabLogin').classList.toggle('active', mode === 'login');
    $('#tabSignup').classList.toggle('active', mode === 'signup');
    $('#tabLogin').setAttribute('aria-selected', String(mode === 'login'));
    $('#tabSignup').setAttribute('aria-selected', String(mode === 'signup'));
    $('#signupOnly').classList.toggle('hidden', mode !== 'signup');
    $('#authSubmit').textContent = mode === 'login' ? 'Sign in' : 'Create my account';
    $('#authPassword').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
    $('#authError').classList.add('hidden');
  };
  $('#tabLogin').onclick = () => setMode('login');
  $('#tabSignup').onclick = () => setMode('signup');
  $('#authEye').onclick = () => {
    const inp = $('#authPassword');
    inp.type = inp.type === 'password' ? 'text' : 'password';
  };
  $('#authTheme').onclick = () => {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    store.set('theme', next);
  };
  const last = store.get('lastUsername');
  if (last) $('#authUsername').value = last;
  setMode(last ? 'login' : 'signup');

  $('#authForm').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = $('#authSubmit');
    const err = $('#authError');
    err.classList.add('hidden');
    btn.disabled = true;
    const original = btn.textContent;
    btn.textContent = authMode === 'login' ? 'Signing in…' : 'Creating account…';
    try {
      const payload = {
        username: $('#authUsername').value.trim(),
        password: $('#authPassword').value,
      };
      if (authMode === 'signup') {
        Object.assign(payload, {
          displayName: $('#authDisplay').value.trim(),
          emoji: pickEmoji, color: pickColor,
          inviteCode: $('#authInvite').value.trim(),
        });
      }
      const res = await api(`/api/auth/${authMode}`, { method: 'POST', body: payload, auth: false });
      store.set('lastUsername', payload.username.toLowerCase());
      $('#authPassword').value = '';
      const created = authMode === 'signup';
      await enterApp(res);
      // Ask once, straight after signup. The dialog's button supplies the tap
      // the browser requires before it will show its permission prompt.
      if (created) { store.set('notifOffered', true); setTimeout(() => notificationsWelcome(), 900); }
      else offerNotificationsOnce();
    } catch (ex) {
      err.textContent = ex.message;
      err.classList.remove('hidden');
      if (/invite-only/i.test(ex.message)) $('#inviteField').classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = original;
    }
  });
}

/** Accounts created before this version get the same offer, once per device.
 *  Nobody should have to hunt through Settings to switch notifications on. */
function offerNotificationsOnce() {
  if (S.nativePush) {
    store.set('notifOffered', true);
    return;
  }
  if (store.get('notifOffered')) return;
  if (!('Notification' in window) || Notification.permission !== 'default') {
    store.set('notifOffered', true);
    return;
  }
  store.set('notifOffered', true);
  setTimeout(() => notificationsWelcome(), 900);
}

function paintAuthAvatar() {
  paintAvatar($('#authAvatarPreview'), { emoji: pickEmoji, color: pickColor });
}

function showAuth(message, { keepSession = false } = {}) {
  if (inCall()) hangUp('signout');
  stopRealtime();
  S.token = null; S.user = null; S.code = null; S.rooms = [];
  if (!keepSession) {
    store.del('token');
    store.del('sessionSnapshot');
  }
  $('#app').classList.add('hidden');
  $('#auth').classList.remove('hidden');
  closeModal();
  closeRightPanel();
  if (message) {
    const err = $('#authError');
    err.textContent = message;
    err.classList.remove('hidden');
  }
  document.title = 'QUASAR';
}

/* ── entering the app ────────────────────────────────────────────────── */

async function registerNativePushFromUrl() {
  const params = new URLSearchParams(location.search);
  window.__QUASAR_NATIVE_CALLS = params.get('_nativeCalls') === '1';
  const token = params.get('_notifyToken');
  if (!token) return false;
  params.delete('_notifyToken');
  const search = params.toString();
  const cleanUrl = location.pathname + (search ? '?' + search : '') + location.hash;
  history.replaceState({}, '', cleanUrl);
  try {
    await registerFcmToken(token);
    store.set('notifOffered', true);
    return true;
  } catch {
    return false;
  }
}

async function handleCallActionFromUrl() {
  const params = new URLSearchParams(location.search);
  const action = params.get('_callAction');
  if (!action) return false;
  const payload = {
    callId: params.get('_callId'),
    callerId: params.get('_callCallerId'),
    callerName: params.get('_callName'),
    callerAvatar: params.get('_callAvatar'),
    callToken: params.get('_callToken'),
    video: params.get('_callVideo') === 'true',
  };
  for (const key of ['_callAction', '_callId', '_callCallerId', '_callName', '_callAvatar', '_callToken', '_callVideo']) {
    params.delete(key);
  }
  const search = params.toString();
  history.replaceState({}, '', location.pathname + (search ? '?' + search : '') + location.hash);
  if (action === 'decline') {
    await api('/api/push/call-action', {
      method: 'POST',
      auth: false,
      body: {
        token: payload.callToken,
        callId: payload.callId,
        callerId: payload.callerId,
        action: 'decline',
      },
    }).catch(() => {});
    return true;
  }
  if (action === 'open') {
    openIncomingPushCall(payload);
    return true;
  }
  return acceptPushCall(payload);
}

async function enterApp(res) {
  S.token = res.token;
  S.user = res.user;
  S.rooms = res.rooms || [];
  S.friends = res.friends || { friends: [], incoming: [], outgoing: [], blocked: [] };
  S.prefs = { ...S.prefs, ...(res.user.prefs || {}), ...store.get('prefs', {}) };
  store.set('token', res.token);
  store.set('sessionSnapshot', {
    user: res.user,
    rooms: res.rooms || [],
    friends: res.friends || { friends: [], incoming: [], outgoing: [], blocked: [] },
  });
  applyPrefs();
  await registerNativePushFromUrl();

  $('#auth').classList.add('hidden');
  $('#app').classList.remove('hidden');
  loadNitro().then(() => {
    const ta = $('#input');
    if (ta) ta.setAttribute('maxlength', String(NITRO.messageChars || 2000));
    if (NITRO.boostUnlockPending) showBoostUnlock();
  });
  refreshEmoji();       // custom emoji from every chat
  refreshPush();        // keep this device registered for notifications
  renderMeBar();
  renderChatList();
  await handleCallActionFromUrl();
  connectInbox();

  const code = hashCode();
  if (code) await openRoom(code);
  else goHome({ clearHash: false });
}

async function signOut() {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
  showAuth();
}

/* ── rooms ───────────────────────────────────────────────────────────── */

function scrollChatToLatest() {
  const stream = $('#stream');
  if (!stream) return;
  const previous = stream.style.scrollBehavior;
  stream.style.scrollBehavior = 'auto';
  stream.scrollTop = stream.scrollHeight;
  requestAnimationFrame(() => {
    stream.scrollTop = stream.scrollHeight;
    stream.style.scrollBehavior = previous;
  });
}

function scheduleChatToLatest() {
  scrollChatToLatest();
  requestAnimationFrame(scrollChatToLatest);
  setTimeout(scrollChatToLatest, 80);
  setTimeout(scrollChatToLatest, 320);
}

function renderChannelBar(room) {
  const bar = $('#channelBar');
  const list = $('#channelList');
  const add = $('#addChannelBtn');
  const channels = room?.channels || [];
  bar.classList.toggle('hidden', !channels.length);
  add.classList.toggle('hidden', !S.permissions.createChannels);
  list.textContent = '';
  for (const channel of channels) {
    const voice = channel.type === 'voice';
    list.append(el('button', {
      class: 'channel-item' + (String(channel.code) === String(S.code) ? ' active' : ''),
      type: 'button',
      onclick: () => openRoom(channel.code),
    },
      el('span', { class: 'channel-icon', text: voice ? '🔊' : '#' }),
      el('span', { class: 'channel-name', text: channel.name }),
      voice ? el('span', { class: 'channel-kind', text: 'VOICE' }) : null));
  }
}

async function openRoom(code) {
  code = String(code).toLowerCase();
  // Unknown code: it may be an invite link, so join before loading state.
  // Joining returns the ROOM code, which differs from the invite code.
  if (!S.rooms.some(r => r.code === code)) {
    try {
      const joined = await api('/api/rooms/join', { method: 'POST', body: { code } });
      code = joined.code;
      await refreshRooms();
    } catch (err) {
      toast(err.message, 'err');
      showView(S.rooms.length ? 'chat' : 'empty');
      return;
    }
  }
  // The official group is a channel container. Open its text channel instead
  // of leaving the user on a parent room where regular members cannot post.
  if (code === OFFICIAL_GROUP_CODE) {
    const parent = S.rooms.find(r => r.code === OFFICIAL_GROUP_CODE);
    const chat = parent?.channels?.find(c => String(c.name).toLowerCase() === 'chat');
    if (chat?.code) code = String(chat.code).toLowerCase();
  }
  if (voiceIsActive()) leaveVoiceChannel();
  resetVoiceMessages();
  S.code = code;
  S.messages = []; S.threadMessages = []; S.polls = {}; S.replyTo = null; S.editing = null;
  S.uploads = []; S.hasMore = false; S.seq = 0; S.rev = -1; S.unreadMarker = null;
  $('#messages').textContent = '';
  $('#uploadBar').classList.add('hidden');
  $('#replyBar').classList.add('hidden');
  $('#input').value = '';
  closeRightPanel();
  showView('chat');
  location.hash = `#/r/${code}`;

  try {
    const data = await api(`/api/rooms/${code}/state`);
    applyRoomState(data, true);
    watchRoom(code);
    const draft = store.get('draft.' + code);
    if (draft) { $('#input').value = draft; autosize(); }
    if (S.prefs.showMemberList !== false && data.room.kind === 'group' && window.innerWidth > 1150) {
      renderMembersPanel();
    }
    $('#input').focus({ preventScroll: true });
    scheduleChatToLatest();
  } catch (err) {
    toast(err.message, 'err');
    showView('empty');
  }
}

function applyRoomState(data, initial = false) {
  if (data.unchanged) return;
  S.room = data.room;
  S.members = data.members;
  S.permissions = data.permissions || {};
  S.seq = data.room.seq;
  S.rev = data.room.rev;
  S.emoji = data.emoji || [];
  refreshEmoji();
  S.notify = data.notify || 'all';
  S.timedOutUntil = data.timedOutUntil || null;
  if (data.polls) Object.assign(S.polls, data.polls);

  // Header
  const isDm = data.room.kind === 'dm';
  const others = (data.members || []).filter(m => String(m.id) !== String(S.user.id));
  const channelName = data.room.parentCode ? data.room.name : null;
  const title = isDm
    ? (others.length === 1 ? others[0].displayName : others.map(o => o.displayName).join(', ') || data.room.name)
    : (data.room.parentName || data.room.name);
  let entity = { emoji: data.room.icon || '🌌', color: '#8b5cf6' }, presence = null;
  if (isDm && others.length === 1) { entity = others[0]; presence = others[0].presence; }
  else if (isDm) { entity = { emoji: '👥', color: '#8b5cf6' }; }
  $('#chatName').textContent = '';
  $('#chatName').append(document.createTextNode(isDm ? (others.length === 1 ? others[0].displayName : others.map(o => o.displayName).join(', ') || data.room.name) : title));
  if (data.room.official) $('#chatName').append(el('span', { class: 'official-tag', text: 'QUASAR OFFICIAL' }));
  $('#chatTopic').textContent = isDm
    ? (others.length === 1 ? '@' + (others[0].usernameDisplay || others[0].username) + (others[0].statusText ? ' · ' + others[0].statusText : '') : `${data.members.length} people`)
    : (channelName ? `#${channelName} · ` : '') + (data.room.topic || `${data.members.length} members`);
  paintAvatar($('#chatAvatar'), entity, { presence });
  $('#chatAvatar').classList.toggle('square', !isDm);
  renderChannelBar(data.room);
  const voiceMode = data.room.channelType === 'voice';
  $('#viewChat').classList.toggle('voice-mode', voiceMode);
  $('#voicePanel').classList.toggle('hidden', !voiceMode);
  if (voiceMode) mountVoicePanel($('#voicePanel'), data.room);
  else if (voiceIsActive()) leaveVoiceChannel();
  $('#btnInvite').classList.toggle('hidden', isDm);
  // One-to-one chats can be called; group rooms keep the button out of the way.
  const callPeer = isDm && others.length === 1 ? others[0] : null;
  S.callPeer = callPeer;
  $('#btnCall').classList.toggle('hidden', !callPeer);
  $('#btnRoomSettings').classList.remove('hidden');
  $('#pinCount').classList.toggle('hidden', !data.pinCount);
  $('#pinCount').textContent = String(data.pinCount || 0);
  // A visible bar keeps pins reachable on mobile, where the header icon hides.
  const pinBar = $('#pinnedBar');
  pinBar.classList.toggle('hidden', !data.pinCount);
  if (data.pinCount) {
    pinBar.textContent = '';
    pinBar.append(el('span', { text: '📌' }),
      el('span', { text: `${data.pinCount} pinned message${data.pinCount === 1 ? '' : 's'} — tap to view` }));
  }

  // Messages
  if (initial) {
    S.messages = data.messages;
    S.hasMore = data.hasMore;
    S.lastReadSeq = data.lastReadSeq || 0;
    S.unreadMarker = S.lastReadSeq;
    $('#welcome').classList.remove('hidden');
    $('#welcome').textContent = '';
    $('#welcome').append(
      el('div', { class: 'welcome-orb', text: entity.emoji || '🌌' }),
      el('h3', { text: isDm ? title : `Welcome to ${title}` }),
      el('p', { text: isDm ? `This is the start of your conversation with ${title}.`
        : (data.room.topic || 'This is the beginning of this group. Invite friends to get it going.') }));
    renderStream(S.messages, $('#messages'), { unreadAt: S.unreadMarker });
    $('#loadOlder').classList.toggle('hidden', !S.hasMore);
    const focus = new URLSearchParams(location.hash.split('?')[1] || '').get('m');
    if (focus) setTimeout(() => jumpTo(focus), 250);
    else scheduleChatToLatest();
  } else {
    const known = new Set(S.messages.map(m => m.id));
    for (const m of data.messages) {
      if (!known.has(m.id)) appendMessage(m);
    }
    for (const [id, reactions] of Object.entries(data.reactions || {})) {
      const m = S.messages.find(x => x.id === id);
      if (m && JSON.stringify(m.reactions) !== JSON.stringify(reactions)) {
        m.reactions = reactions;
        const node = document.querySelector(`[data-msg-id="${id}"] .reactions`);
        if (node) paintReactions(node, m);
      }
    }
  }
  renderTyping(data.typing || []);
  updateComposerState();
  renderChatList();
  if (S.rightPanel === 'members') renderMembersPanel();
  markRead();
}

async function syncState() {
  if (!S.code || S.syncing) return undefined;
  S.syncing = true;
  const seq0 = S.seq, rev0 = S.rev, count0 = S.messages.length;
  try {
    const data = await api(`/api/rooms/${S.code}/state?since=${S.seq}&rev=${S.rev}`);
    applyRoomState(data);
    // Tells the poller whether it can slow down. Quiet chats cost less.
    return S.seq !== seq0 || S.rev !== rev0 || S.messages.length !== count0;
  } catch (err) {
    if (err.status === 403 || err.status === 404) {
      S.code = null;
      await refreshRooms();
      showView('empty');
    }
  } finally { S.syncing = false; }
}

async function refreshRooms() {
  if (!S.token) return;
  try {
    const res = await api('/api/rooms');
    S.rooms = res.rooms;
    renderChatList();
    sendWatch();
  } catch { /* offline */ }
}

async function refreshFriends() {
  try {
    S.friends = await api('/api/friends');
    renderChatList();
    if (S.view === 'friends') renderFriendsView();
  } catch { /* offline */ }
}

const markRead = debounce(async () => {
  if (!S.code || !S.messages.length) return;
  const seq = S.messages[S.messages.length - 1].seq;
  if (seq <= S.lastReadSeq) return;
  try {
    await api(`/api/rooms/${S.code}/read`, { method: 'POST', body: { seq } });
    S.lastReadSeq = seq;
    const room = S.rooms.find(r => r.code === S.code);
    if (room) { room.unread = 0; room.mentions = 0; renderChatList(); }
  } catch { /* ignore */ }
}, 400);

async function loadOlder() {
  if (!S.messages.length || !S.hasMore) return;
  const btn = $('#loadOlder');
  btn.disabled = true; btn.textContent = 'Loading…';
  const stream = $('#stream');
  const prevHeight = stream.scrollHeight;
  try {
    const res = await api(`/api/rooms/${S.code}/history?before=${S.messages[0].seq}`);
    S.messages = [...res.messages, ...S.messages];
    S.hasMore = res.hasMore;
    renderStream(S.messages, $('#messages'), { unreadAt: S.unreadMarker });
    btn.classList.toggle('hidden', !S.hasMore);
    requestAnimationFrame(() => { stream.scrollTop = stream.scrollHeight - prevHeight; });
  } catch (err) { toast(err.message, 'err'); }
  finally { btn.disabled = false; btn.textContent = 'Load earlier messages'; }
}

async function jumpTo(id) {
  let node = document.querySelector(`[data-msg-id="${id}"]`);
  if (!node) {
    try {
      const res = await api(`/api/rooms/${S.code}/around?messageId=${id}`);
      S.messages = res.messages;
      renderStream(S.messages, $('#messages'), { unreadAt: null });
      node = document.querySelector(`[data-msg-id="${id}"]`);
    } catch (err) { toast(err.message, 'err'); return; }
  }
  if (node) {
    node.scrollIntoView({ block: 'center', behavior: 'smooth' });
    node.classList.add('highlight');
    setTimeout(() => node.classList.remove('highlight'), 1700);
  }
}

/* ── composer ────────────────────────────────────────────────────────── */

function autosize() {
  const ta = $('#input');
  ta.style.height = 'auto';
  ta.style.height = Math.min(190, ta.scrollHeight) + 'px';
  const n = ta.value.length;
  $('#charCount').textContent = n > 3200 ? `${n}/4000` : '';
}

function updateComposerState() {
  const timedOut = S.timedOutUntil && S.timedOutUntil > Date.now();
  const cannotSend = !S.permissions.send;
  const bar = $('#timeoutBar');
  const notice = timedOut
    ? (() => {
    const mins = Math.max(1, Math.ceil((S.timedOutUntil - Date.now()) / 60000));
      return `You are timed out for another ${mins} minute${mins === 1 ? '' : 's'}.`;
    })()
    : cannotSend
      ? (S.room?.channelType === 'voice'
        ? 'This is a voice channel. Join the voice room to talk.'
        : S.room?.official && String(S.room?.name).toLowerCase() !== 'chat'
          ? 'Only the Group Owner, Staff, or App Owner can post in this channel.'
          : 'You cannot send messages in this channel.')
      : '';
  bar.classList.toggle('hidden', !notice);
  bar.textContent = notice;
  $('#composer').classList.toggle('disabled', !!timedOut || cannotSend);
  $('#pollBtn').classList.toggle('hidden', !S.permissions.createPoll);
  updateVoiceMessages();
  const name = S.room?.kind === 'dm' ? $('#chatName').textContent : (S.room?.name || 'this chat');
  const narrow = window.matchMedia?.('(max-width: 520px)').matches;
  const shortName = name.length > 18 ? `${name.slice(0, 16)}…` : name;
  $('#input').placeholder = S.editing
    ? 'Edit your message…'
    : narrow ? 'Message…' : `Message ${shortName}`;
}

function setReply(m) {
  S.replyTo = m;
  $('#replyBar').classList.remove('hidden');
  $('#replyName').textContent = m.displayName;
  $('#input').focus();
}
function clearReply() {
  S.replyTo = null;
  $('#replyBar').classList.add('hidden');
}

function startEdit(m) {
  S.editing = m;
  $('#input').value = m.body;
  $('#replyBar').classList.remove('hidden');
  $('#replyName').textContent = 'Editing message — Esc to cancel';
  autosize();
  $('#input').focus();
}
function cancelEdit() {
  S.editing = null;
  $('#input').value = '';
  clearReply();
  autosize();
}

const SLASH = {
  shrug: () => '¯\\_(ツ)_/¯',
  tableflip: () => '(╯°□°）╯︵ ┻━┻',
  unflip: () => '┬─┬ ノ( ゜-゜ノ)',
  lenny: () => '( ͡° ͜ʖ ͡°)',
};

async function sendMessage() {
  const ta = $('#input');
  let text = ta.value.trim();
  const files = S.uploads.filter(u => u.key);
  if (S.uploads.some(u => !u.key)) {
    toast('Wait for attachments to finish uploading.', 'err');
    return false;
  }
  if (!text && !files.length) return false;
  if (!S.code) return false;

  // Slash commands
  const slash = /^\/(\w+)\s*(.*)$/.exec(text);
  if (slash) {
    const [, cmd, rest] = slash;
    if (SLASH[cmd]) text = (rest ? rest + ' ' : '') + SLASH[cmd]();
    else if (cmd === 'me' && rest) text = `*${rest}*`;
    else if (cmd === 'spoiler' && rest) text = `||${rest}||`;
    else if (cmd === 'roll') {
      const max = Math.max(2, Math.min(1000, Number(rest) || 100));
      text = `🎲 rolled **${1 + Math.floor(Math.random() * max)}** (1–${max})`;
    } else if (cmd === 'poll') {
      if (!S.permissions.createPoll) {
        toast('Polls are disabled for regular members in this group.', 'err');
        return;
      }
      pollDialog(p => postPoll(p)); ta.value = ''; autosize(); return;
    }
  }

  if (S.editing) {
    const id = S.editing.id;
    cancelEdit();
    try {
      const res = await api(`/api/messages/${id}/edit`, { method: 'POST', body: { body: text } });
      replaceMessage(res.message);
      return true;
    } catch (err) {
      toast(err.message, 'err');
      $('#input').value = text;
      return false;
    }
  }

  ta.value = '';
  autosize();
  store.del('draft.' + S.code);
  const payload = {
    body: text,
    replyTo: S.replyTo?.id || null,
    attachments: files.map(f => f.key),
    voiceMessage: files.some(f => f.voiceMessage && f.mime?.startsWith('audio/')),
  };
  clearReply();
  S.uploads = [];
  renderUploads();
  sendTyping(false);

  try {
    const res = await api(`/api/rooms/${S.code}/messages`, { method: 'POST', body: payload });
    if (!S.messages.some(m => String(m.id) === String(res.message.id))) appendMessage(res.message, { force: true });
    S.seq = Math.max(S.seq, res.message.seq);
    ping('out');
    markRead();
    refreshRooms();
  } catch (err) {
    toast(err.message, 'err');
    $('#input').value = text;
    S.uploads = files;
    renderUploads();
    autosize();
    return false;
  }
  return true;
}

async function postPoll(poll) {
  try {
    const res = await api(`/api/rooms/${S.code}/messages`, { method: 'POST', body: { body: '', poll } });
    if (!S.messages.some(m => String(m.id) === String(res.message.id))) {
      appendMessage(res.message, { force: true });
    }
    S.seq = Math.max(S.seq, res.message.seq);
    refreshRooms();
  } catch (err) { toast(err.message, 'err'); }
}

let typingSent = false;
let typingTimer = null;
function sendTyping(on) {
  if (!S.code) return;
  if (on === typingSent) return;
  typingSent = on;
  api(`/api/rooms/${S.code}/typing`, { method: 'POST', body: { on } }).catch(() => {});
}
function touchTyping() {
  sendTyping(true);
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => sendTyping(false), 4000);
}

function renderTyping(list) {
  const bar = $('#typing');
  const names = list.filter(t => String(t.userId) !== String(S.user.id)).map(t => t.displayName);
  if (!names.length) { bar.textContent = ''; return; }
  bar.textContent = '';
  bar.append(el('span', { class: 'typing-dots' }, el('i'), el('i'), el('i')));
  const text = names.length === 1 ? `${names[0]} is typing…`
    : names.length === 2 ? `${names[0]} and ${names[1]} are typing…`
    : `${names.length} people are typing…`;
  bar.append(document.createTextNode(text));
}

/* ── uploads ─────────────────────────────────────────────────────────── */

function renderUploads() {
  const bar = $('#uploadBar');
  bar.textContent = '';
  bar.classList.toggle('hidden', S.uploads.length === 0);
  for (const u of S.uploads) {
    const chip = el('div', { class: 'upload-chip' + (u.key ? '' : ' pending') },
      u.mime?.startsWith('image/') && u.url ? el('img', { src: u.url, alt: '' }) : el('span', { text: u.voiceMessage ? '🎙' : '📎' }),
      el('span', { class: 'uc-name', text: u.filename }),
      u.key ? null : el('span', {
        class: 'uc-progress',
        text: u.progress ? Math.round(u.progress * 100) + '%' : (u.size > NITRO.partBytes ? 'sending…' : '…'),
      }),
      el('button', { title: 'Remove', onclick: () => { S.uploads = S.uploads.filter(x => x !== u); renderUploads(); } }, '✕'));
    bar.append(chip);
  }
}

async function uploadFiles(fileList, { voiceMessage = false, throwOnError = false } = {}) {
  const files = [...fileList].slice(0, 10 - S.uploads.length);
  const uploaded = [];
  for (const file of files) {
    const entry = {
      filename: file.name,
      mime: normalizeUploadMime(file.type, file.name),
      size: file.size,
      key: null,
      url: null,
      progress: 0,
      voiceMessage,
    };
    S.uploads.push(entry);
    renderUploads();
    try {
      const res = await uploadBlob(file, {
        room: S.code,
        onProgress: f => { entry.progress = f; renderUploads(); },
      });
      Object.assign(entry, res);
      entry.progress = 1;
    } catch (err) {
      toast(`${file.name}: ${err.message}`, 'err');
      S.uploads = S.uploads.filter(x => x !== entry);
      renderUploads();
      if (throwOnError) throw err;
      continue;
    }
    renderUploads();
    uploaded.push(entry);
  }
  return uploaded[0] || null;
}

/* ── autocomplete (@mentions and :emoji:) ────────────────────────────── */

let acItems = [];
let acIndex = 0;
let acKind = null;

function closeAutocomplete() {
  acItems = []; acKind = null;
  hideContextMenu();
}

function updateAutocomplete() {
  const ta = $('#input');
  const upto = ta.value.slice(0, ta.selectionStart);
  const mention = /(?:^|\s)@([a-z0-9_]{0,20})$/i.exec(upto);
  const emoji = /(?:^|\s):([a-z0-9_]{2,20})$/.exec(upto);
  if (mention) {
    const q = mention[1].toLowerCase();
    acItems = S.members.filter(m => m.username.startsWith(q) || m.displayName.toLowerCase().startsWith(q)).slice(0, 8);
    acKind = 'mention';
  } else if (emoji) {
    const q = emoji[1].toLowerCase();
    const custom = emojiCatalogue().filter(e => e.name.startsWith(q)).slice(0, 5)
      .map(e => ({ char: `:${e.name}:`, name: e.name + '  (custom)', url: e.url }));
    acItems = [...custom, ...searchEmoji(q, 8 - custom.length)];
    acKind = 'emoji';
  } else { closeAutocomplete(); return; }
  if (!acItems.length) { closeAutocomplete(); return; }
  acIndex = 0;
  const r = $('#composer').getBoundingClientRect();
  const items = acItems.map((item, i) => ({
    label: acKind === 'mention' ? `@${item.usernameDisplay || item.username} — ${item.displayName}`
      : (item.url ? `:${item.name}` : `${item.char}  ${item.name}`),
    action: () => applyAutocomplete(i),
  }));
  contextMenu(r.left + 8, r.top - Math.min(300, items.length * 36) - 8, items);
}

function applyAutocomplete(index = acIndex) {
  const ta = $('#input');
  const item = acItems[index];
  if (!item) return;
  const upto = ta.value.slice(0, ta.selectionStart);
  const after = ta.value.slice(ta.selectionStart);
  if (acKind === 'mention') {
    ta.value = upto.replace(/@([a-z0-9_]*)$/i, '@' + item.username + ' ') + after;
  } else {
    if (!item.url) rememberEmoji(item.char);
    ta.value = upto.replace(/:([a-z0-9_]*)$/, item.char + ' ') + after;
  }
  closeAutocomplete();
  ta.focus();
  autosize();
}

/* ── realtime wiring ─────────────────────────────────────────────────── */

function onRoomEvent(ev) {
  if (ev.type === 'tick') return syncState();        // polling-fallback heartbeat
  if (String(ev.type).startsWith('voice-')) {
    handleVoiceEvent(ev);
    return;
  }
  if (ev.type === 'message') {
    if (ev.threadId) {
      if (S.thread && String(S.thread.id) === String(ev.threadId)) {
        S.threadMessages.push(ev.message);
        openThreadPanel(S.thread);
      }
      const parentId = ev.rootMessageId || ev.message.replyTo;
      const parent = parentId && S.messages.find(m => m.id === parentId);
      if (parent) { parent.replyCount = (parent.replyCount || 0) + 1; replaceMessage(parent); }
      return;
    }
    if (S.messages.some(m => String(m.id) === String(ev.message.id))) return;
    const mine = String(ev.message.userId) === String(S.user.id);
    appendMessage(ev.message);
    S.seq = Math.max(S.seq, ev.message.seq);
    if (!mine) {
      const mentioned = ev.message.mentionEveryone || (ev.message.mentions || []).includes(String(S.user.id));
      ping(mentioned ? 'mention' : 'in');
      maybeNotify(ev.message, mentioned);
    }
    markRead();
    refreshRooms();
    return;
  }
  if (ev.type === 'edit') { replaceMessage(ev.message); return; }
  if (ev.type === 'delete') { markDeleted(ev.messageId); return; }
  if (ev.type === 'reactions') {
    const m = S.messages.find(x => x.id === ev.messageId);
    if (m) {
      m.reactions = ev.reactions;
      const node = document.querySelector(`[data-msg-id="${ev.messageId}"] .reactions`);
      if (node) paintReactions(node, m);
    }
    return;
  }
  if (ev.type === 'poll') {
    S.polls[ev.messageId] = ev.tally;
    const m = S.messages.find(x => x.id === ev.messageId);
    if (m) replaceMessage(m);
    return;
  }
  if (ev.type === 'typing') {
    if (String(ev.userId) === String(S.user.id)) return;
    if (ev.on) S.typing.set(String(ev.userId), ev.displayName);
    else S.typing.delete(String(ev.userId));
    renderTyping([...S.typing].map(([userId, displayName]) => ({ userId, displayName })));
    return;
  }
  if (ev.type === 'pin' || ev.type === 'emoji' || ev.type === 'room'
      || ev.type === 'thread' || ev.type === 'threadArchive' || ev.type === 'poke') {
    syncState();
    if (ev.type === 'emoji') refreshEmoji();
    if (ev.type === 'room' && ev.name) $('#chatName').textContent = ev.name;
    return;
  }
}

let activityTimer = null;
function onInboxEvent(ev) {
  if (ev.type === 'call') { handleCallEvent(ev); return; }
  if (ev.type === 'boost-unlocked') {
    NITRO.boostUnlockPending = true;
    showBoostUnlock();
    loadNitro();
    return;
  }
  if (ev.type === 'activity') {
    clearTimeout(activityTimer);
    activityTimer = setTimeout(() => { if (!document.hidden) refreshRooms(); }, 250);
    return;
  }
  if (ev.type === 'friends') { refreshFriends(); return; }
  if (ev.type === 'rooms') { refreshRooms(); return; }
  if (ev.type === 'me') { refreshMe(); return; }
  if (ev.type === 'banned') {
    const until = ev.ban?.until ? new Date(ev.ban.until).toLocaleString() : null;
    toast(ev.ban?.permanent || !until
      ? `You were banned from this site.${ev.ban?.reason ? ' ' + ev.ban.reason : ''}`
      : `You were banned until ${until}.${ev.ban?.reason ? ' ' + ev.ban.reason : ''}`, 'err');
    showAuth();
    return;
  }
}

/** Re-read our own account (staff role or BOOST changed while we were online). */
async function refreshMe() {
  try {
    const res = await api('/api/me');
    S.user = { ...S.user, ...(res.user || res.account) };
    renderMeBar();
    loadNitro().then(() => {
      if (NITRO.boostUnlockPending) showBoostUnlock();
    });
    window.dispatchEvent(new CustomEvent('quasar:me'));
  } catch { /* the next sync will catch up */ }
}

function maybeNotify(message, mentioned) {
  if (!S.prefs.desktopNotifications) return;
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const room = S.rooms.find(r => r.code === S.code);
  if (room?.notify === 'none') return;
  if (room?.notify === 'mentions' && !mentioned) return;
  if (!document.hidden && isScrolledNearBottom($('#stream'))) return;
  try {
    const roomName = S.room?.name || 'QUASAR';
    const n = new Notification('QUASAR', {
      body: `${message.displayName} · ${roomName}: ${String(message.body || 'Sent an attachment').slice(0, 120)}`,
      icon: '/icons/icon-192.png',
      tag: 'quasar-room-' + S.code,
      data: { url: `/#/r/${S.code}` },
    });
    n.onclick = () => {
      window.focus();
      location.hash = `#/r/${S.code}`;
      n.close();
    };
  } catch { /* notifications blocked */ }
}

function setConnStatus(mode) {
  const dot = $('#connState');
  dot.className = 'conn-state' + (mode === 'poll' ? ' poll' : mode === 'live' ? '' : ' off');
  dot.title = mode === 'live' ? 'Live — WebSocket connected'
    : mode === 'poll' ? 'Polling — WebSockets unavailable'
    : 'Reconnecting…';
}

/* ── quick switcher ──────────────────────────────────────────────────── */

function openQuickSwitcher() {
  const box = $('#quickSwitcher');
  box.textContent = '';
  box.classList.remove('hidden');
  const input = el('input', { type: 'text', placeholder: 'Jump to a conversation or friend…', 'aria-label': 'Search' });
  const list = el('div', { class: 'qs-list' });
  const container = el('div', { class: 'qs-box' }, input, list,
    el('div', { class: 'qs-hint', text: '↑↓ to navigate · Enter to open · Esc to close' }));
  box.append(container);
  box.onmousedown = e => { if (e.target === box) closeQuickSwitcher(); };

  let entries = [];
  let sel = 0;
  const build = () => {
    const q = input.value.trim().toLowerCase();
    entries = [];
    for (const r of S.rooms) {
      const isDm = r.kind === 'dm';
      const others = (r.members || []).filter(m => String(m.id) !== String(S.user.id));
      const name = isDm && others.length === 1 ? others[0].displayName : r.name;
      if (q && !name.toLowerCase().includes(q) && !r.code.includes(q)) continue;
      entries.push({
        name, sub: isDm ? 'Direct message' : 'Group · ' + r.code,
        entity: isDm && others.length === 1 ? others[0] : { emoji: r.icon || '🌌', color: '#8b5cf6' },
        run: () => { closeQuickSwitcher(); openRoom(r.code); },
      });
    }
    for (const f of S.friends.friends) {
      if (q && !f.username.includes(q) && !f.displayName.toLowerCase().includes(q)) continue;
      if (entries.some(e => e.name === f.displayName)) continue;
      entries.push({
        name: f.displayName, sub: '@' + (f.usernameDisplay || f.username) + ' · start a message', entity: f,
        run: () => { closeQuickSwitcher(); startDm(f.username); },
      });
    }
    entries = entries.slice(0, 20);
    sel = 0;
    draw();
  };
  const draw = () => {
    list.textContent = '';
    if (!entries.length) { list.append(el('div', { class: 'empty-note', text: 'Nothing found.' })); return; }
    entries.forEach((e, i) => {
      list.append(el('button', {
        class: 'qs-item' + (i === sel ? ' sel' : ''),
        onmouseenter: () => { sel = i; draw(); },
        onclick: e.run,
      }, avatarNode(e.entity, 'ci-avatar'),
        el('div', { class: 'qs-main' }, el('div', { class: 'qs-name', text: e.name }),
          el('div', { class: 'qs-sub', text: e.sub }))));
    });
  };
  input.addEventListener('input', build);
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(entries.length - 1, sel + 1); draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); draw(); }
    else if (e.key === 'Enter') { e.preventDefault(); entries[sel]?.run(); }
    else if (e.key === 'Escape') { e.preventDefault(); closeQuickSwitcher(); }
  });
  build();
  setTimeout(() => input.focus(), 30);
}
function closeQuickSwitcher() { $('#quickSwitcher').classList.add('hidden'); }

/* ── DM helper ───────────────────────────────────────────────────────── */

async function startDm(username) {
  const usernames = String(username).split(',').map(s => s.trim().replace(/^@/, '')).filter(Boolean);
  try {
    const res = await api('/api/dm', { method: 'POST', body: { usernames } });
    await refreshRooms();
    await openRoom(res.code);
  } catch (err) { toast(err.message, 'err'); }
}

/* ── wire actions registry ───────────────────────────────────────────── */

Object.assign(actions, {
  openProfile: profileDialog,
  openThread: async m => {
    try {
      const res = await api(`/api/rooms/${S.code}/threads`, { method: 'POST', body: { messageId: m.id } });
      await openThreadPanel(res.thread);
    } catch (err) { toast(err.message, 'err'); }
  },
  openRoom,
  startDm,
  reply: setReply,
  edit: startEdit,
  refreshRooms,
  syncState,
  jumpTo,
  showPins: renderPinsPanel,
  openSettings: settingsDialog,
  toast,
  call: peer => startCall(peer),
  callByUsername: username => {
    const f = (S.friends?.friends || []).find(x => x.username === String(username).toLowerCase())
      || memberByUsername(username);
    if (!f) { toast('Add them as a friend first, then you can call them.', 'err'); return; }
    startCall(f);
  },
});

/* ── global events ───────────────────────────────────────────────────── */

window.addEventListener('quasar:unauthorized', () => showAuth('Your session expired. Please sign in again.'));
window.addEventListener('quasar:banned', e => {
  const b = e.detail || {};
  const when = b.until ? ` until ${new Date(b.until).toLocaleString()}` : ' permanently';
  showAuth(`This account is banned${when}.${b.reason ? ' Reason: ' + b.reason : ''}`);
});
window.addEventListener('quasar:signout', signOut);
window.addEventListener('quasar:showempty', () => goHome());
window.addEventListener('quasar:showfriends', () => { showView('friends'); renderFriendsView(); });

/* "Mark as read" on a notification: the worker cannot hold a session token, so
 * it asks the page to make the authenticated call. */
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', async ev => {
    if (ev.data?.type !== 'quasar:mark-read' || !ev.data.roomCode || !S.token) return;
    const room = S.rooms.find(r => r.code === ev.data.roomCode);
    if (!room) return;
    try {
      await api(`/api/rooms/${room.code}/read`, { method: 'POST', body: { seq: room.seq } });
      await refreshRooms();
    } catch { /* offline — the badge clears next open */ }
  });
}
window.addEventListener('quasar:me', () => { renderMeBar(); });
window.addEventListener('quasar:uploads-changed', renderUploads);
window.addEventListener('quasar:friends', () => {
  renderChatList();
  // Leave the "Add friend" pane alone so its confirmation message survives.
  if (S.view === 'friends' && S.friendTab !== 'add') renderFriendsView();
});
window.addEventListener('hashchange', () => {
  const code = hashCode();
  if (code && code !== S.code) openRoom(code);
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { refreshRooms(); if (S.code) syncState(); }
});
window.addEventListener('focus', () => { if (S.token) { refreshRooms(); if (S.code) syncState(); } });
window.addEventListener('beforeunload', () => {
  if (S.code && $('#input').value.trim()) store.set('draft.' + S.code, $('#input').value);
});

/* ── boot ────────────────────────────────────────────────────────────── */

function wireUI() {
  // rail + sidebar
  $('#railHome').onclick = () => goHome();
  $('#railFriends').onclick = $('#sideFriends').onclick = () => { showView('friends'); renderFriendsView(); };
  $('#railBookmarks').onclick = $('#sideSaved').onclick = () => { showView('saved'); renderSavedView(); };
  $('#railSearch').onclick = () => { if (S.view !== 'chat') showView('friends'); renderSearchPanel(); };
  $('#railNewRoom').onclick = $('#newGroupBtn').onclick = $('#emptyCreateGroup').onclick = newRoomDialog;
  for (const id of ['railSettings', 'meSettings', 'mobileAccountSettings']) {
    $('#' + id).onclick = () => settingsDialog();
  }
  for (const id of ['meBell', 'mobileAccountBell']) {
    $('#' + id).onclick = () => settingsDialog('notifications');
  }
  for (const id of ['railMe', 'meAvatar', 'mobileAccountAvatar']) {
    $('#' + id).onclick = () => profileDialog(S.user.username);
  }
  $('#meStatusBtn').onclick = statusDialog;
  // On a phone the drawer is cramped: make the name and status open it too.
  $('#meName').onclick = statusDialog;
  $('#meStatus').onclick = statusDialog;
  $('#mobileAccountName').onclick = statusDialog;
  $('#mobileAccountStatus').onclick = statusDialog;
  $('#newDmBtn').onclick = newDmDialog;
  $('#emptyJoinBtn').onclick = $('#emptyJoinGroup').onclick = joinRoomDialog;
  const goAddFriend = () => { showView('friends'); S.friendTab = 'add'; renderFriendsView(); };
  $('#emptyAddFriend').onclick = $('#homeAddFriend').onclick = goAddFriend;
  $('#homeSearch').onclick = openQuickSwitcher;
  $('#homeNew').onclick = e => {
    e.stopPropagation();   // the document click handler would otherwise close it
    const r = e.currentTarget.getBoundingClientRect();
    contextMenu(r.right, r.bottom + 6, [
      { label: 'New message', action: () => newDmDialog() },
      { label: 'Create a group', action: () => newRoomDialog() },
      { label: 'Join with a code', action: () => joinRoomDialog() },
    ]);
  };
  $('#quickSwitchBtn').onclick = openQuickSwitcher;

  const leaveChat = e => {
    e?.preventDefault?.();
    if (S.view === 'chat') goHome();
  };
  $('#chatMenu').onclick = leaveChat;
  $('#chatMenu').addEventListener('pointerup', e => {
    if (e.pointerType !== 'mouse') leaveChat(e);
  });
  for (const id of ['friendsMenu', 'savedMenu', 'emptyMenu']) {
    $('#' + id).onclick = () => $('#sidebar').classList.toggle('open');
  }
  document.addEventListener('click', e => {
    if (window.innerWidth <= 760 && !e.target.closest('#sidebar') && !e.target.closest('.only-mobile')) {
      $('#sidebar').classList.remove('open');
    }
  });

  $('#friendTabs').addEventListener('click', e => {
    const btn = e.target.closest('.ftab');
    if (!btn) return;
    S.friendTab = btn.dataset.tab;
    renderFriendsView();
  });

  // chat header
  $('#btnThreads').onclick = () => S.rightPanel === 'threads' ? closeRightPanel() : renderThreadsPanel();
  $('#btnPins').onclick = () => S.rightPanel === 'pins' ? closeRightPanel() : renderPinsPanel();
  $('#btnMembers').onclick = () => S.rightPanel === 'members' ? closeRightPanel() : renderMembersPanel();
  $('#btnSearchRoom').onclick = () => renderSearchPanel(S.room ? `in:${S.code} ` : '');
  $('#btnInvite').onclick = () => inviteDialog(S.code, S.room?.name || '');
  $('#btnCall').onclick = () => { if (S.callPeer) startCall(S.callPeer); };
  $('#btnRoomSettings').onclick = () => roomSettingsDialog();
  $('#rpClose').onclick = closeRightPanel;
  $('#pinnedBar').onclick = renderPinsPanel;
  $('#chatName').onclick = () => roomSettingsDialog();

  // composer
  $('#loadOlder').onclick = loadOlder;
  $('#sendBtn').onclick = sendMessage;
  $('#composer').addEventListener('pointerdown', e => {
    const input = $('#input');
    if (e.target === input || e.target.closest('button')) return;
    e.preventDefault();
    input.focus();
  });
  $('#replyCancel').onclick = () => { if (S.editing) cancelEdit(); else clearReply(); };
  $('#emojiBtn').setAttribute('data-emoji-anchor', '1');
  $('#emojiBtn').onclick = e => openEmojiPicker(e.currentTarget, char => {
    const ta = $('#input');
    const at = ta.selectionStart ?? ta.value.length;
    ta.value = ta.value.slice(0, at) + char + ta.value.slice(at);
    ta.focus();
    ta.selectionStart = ta.selectionEnd = at + char.length;
    autosize();
  });
  $('#pollBtn').onclick = () => pollDialog(postPoll);
  $('#addChannelBtn').onclick = () => {
    const parentCode = S.room?.parentCode || (S.room?.official ? S.room.code : null);
    if (!parentCode) return;
    channelDialog(parentCode, async res => {
      await refreshRooms();
      await openRoom(res.code);
    });
  };
  $('#attachBtn').onclick = () => $('#fileInput').click();
  $('#fileInput').onchange = e => { uploadFiles(e.target.files); e.target.value = ''; };
  window.addEventListener('resize', updateComposerState, { passive: true });
  initVoiceMessages({
    upload: file => uploadFiles([file], { voiceMessage: true, throwOnError: true }),
    send: () => sendMessage(),
  });
  $('#jumpBottom').onclick = () => {
    $('#stream').scrollTop = $('#stream').scrollHeight;
    $('#jumpBottom').classList.add('hidden');
    $('#jumpBottom').dataset.count = '0';
    $('#jumpCount').textContent = '';
    markRead();
  };
  $('#stream').addEventListener('scroll', () => {
    if (isScrolledNearBottom($('#stream'))) {
      $('#jumpBottom').classList.add('hidden');
      $('#jumpBottom').dataset.count = '0';
      $('#jumpCount').textContent = '';
      markRead();
    }
    if ($('#stream').scrollTop < 60 && S.hasMore) loadOlder();
  });

  const ta = $('#input');
  ta.addEventListener('input', () => {
    autosize();
    touchTyping();
    updateAutocomplete();
    if (S.code) store.set('draft.' + S.code, ta.value);
  });
  ta.addEventListener('keydown', e => {
    if (acItems.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); acIndex = (acIndex + 1) % acItems.length; updateAutocomplete(); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); acIndex = (acIndex - 1 + acItems.length) % acItems.length; updateAutocomplete(); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); applyAutocomplete(); return; }
      if (e.key === 'Escape') { e.preventDefault(); closeAutocomplete(); return; }
    }
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'b') { e.preventDefault(); wrapSelection('**'); return; }
    if (mod && e.key.toLowerCase() === 'i') { e.preventDefault(); wrapSelection('*'); return; }
    if (mod && e.key.toLowerCase() === 'e') { e.preventDefault(); wrapSelection('`'); return; }
    if (mod && e.shiftKey && e.key.toLowerCase() === 'x') { e.preventDefault(); wrapSelection('||'); return; }
    if (e.key === 'Enter') {
      const sendNow = S.prefs.sendOnEnter !== false ? !e.shiftKey : mod;
      if (sendNow) { e.preventDefault(); sendMessage(); }
      return;
    }
    if (e.key === 'ArrowUp' && !ta.value) {
      const mine = [...S.messages].reverse().find(m => String(m.userId) === String(S.user.id) && !m.deleted && m.kind !== 'poll');
      if (mine) { e.preventDefault(); startEdit(mine); }
      return;
    }
    if (e.key === 'Escape') {
      if (S.editing) { e.preventDefault(); cancelEdit(); }
      else if (S.replyTo) { e.preventDefault(); clearReply(); }
    }
  });
  ta.addEventListener('paste', e => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); uploadFiles(files); }
  });

  // drag & drop
  let dragDepth = 0;
  const modalOpen = () => !!$('#modalRoot').firstChild;
  window.addEventListener('dragenter', e => {
    // While a dialog is open the drop belongs to the dialog, not the composer.
    if (!S.code || modalOpen() || !e.dataTransfer?.types?.includes('Files')) return;
    dragDepth++;
    $('#dragOverlay').classList.remove('hidden');
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) $('#dragOverlay').classList.add('hidden');
  });
  window.addEventListener('dragover', e => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
  window.addEventListener('drop', e => {
    dragDepth = 0;
    $('#dragOverlay').classList.add('hidden');
    // Always stop the browser from navigating to the dropped file.
    if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
    // The avatar drop zone stops propagation, so it never reaches here. Any
    // other drop while a dialog is open is not a chat attachment.
    if (modalOpen() || !S.code || !e.dataTransfer?.files?.length) return;
    uploadFiles(e.dataTransfer.files);
  });

  // Installable app: register the service worker (offline shell only — it never
  // caches /api or /ws, so messages and sessions always come from the network).
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js?v=3.5.17').catch(() => { /* not fatal */ });
    });
  }

  // Reserve room for Netlify's injected badge so it can never cover the send
  // button. Detected at runtime: if the badge is off, nothing changes.
  const syncBadgeSpace = () => {
    const f = document.getElementById('nl-badge-frame') || document.getElementById('nl-hud-frame');
    const rect = f ? f.getBoundingClientRect() : null;
    const visible = !!f && getComputedStyle(f).display !== 'none' && rect.height > 0;
    document.documentElement.classList.toggle('has-nf-badge', visible);
    // Size the gap from the real frame, so nothing is covered even if Netlify
    // changes the badge's dimensions.
    const h = visible ? Math.min(Math.ceil(rect.height) + 4, 140) : 0;
    document.documentElement.style.setProperty('--nf-badge-h', h + 'px');
  };
  syncBadgeSpace();
  new MutationObserver(syncBadgeSpace).observe(document.body, {
    childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'id'],
  });
  window.addEventListener('resize', syncBadgeSpace);

  // global keys
  document.addEventListener('keydown', e => {
    const mod = e.ctrlKey || e.metaKey;
    if (callHotkeys(e)) return;
    // Desktop: walk the conversation list without touching the mouse.
    if (e.altKey && !mod && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      const list = [...S.rooms].sort((a, b) => (b.lastMessage?.ts || 0) - (a.lastMessage?.ts || 0));
      if (!list.length) return;
      e.preventDefault();
      const at = list.findIndex(r => r.code === S.code);
      const next = e.key === 'ArrowDown'
        ? list[(at + 1 + list.length) % list.length]
        : list[(at <= 0 ? list.length : at) - 1];
      if (next) openRoom(next.code);
      return;
    }
    if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); openQuickSwitcher(); return; }
    if (mod && e.key.toLowerCase() === 'f' && S.view === 'chat') { e.preventDefault(); renderSearchPanel(`in:${S.code} `); return; }
    if (e.key === 'Escape') {
      if (!$('#ctxMenu').classList.contains('hidden')) { hideContextMenu(); return; }
      if (!$('#quickSwitcher').classList.contains('hidden')) { closeQuickSwitcher(); return; }
      if (!$('#lightbox').classList.contains('hidden')) { closeLightbox(); return; }
      if (!$('#emojiPicker').classList.contains('hidden')) { closeEmojiPicker(); return; }
      if (S.rightPanel) { closeRightPanel(); return; }
    }
  });

  startRealtime({ room: onRoomEvent, inbox: onInboxEvent, status: setConnStatus });
}

function wrapSelection(marker) {
  const ta = $('#input');
  const start = ta.selectionStart, end = ta.selectionEnd;
  const selected = ta.value.slice(start, end) || 'text';
  ta.value = ta.value.slice(0, start) + marker + selected + marker + ta.value.slice(end);
  ta.focus();
  ta.selectionStart = start + marker.length;
  ta.selectionEnd = start + marker.length + selected.length;
  autosize();
}

/* Safety net behind the inbox socket. Skipped entirely when the socket is up
 * or the app is out of sight — every request costs the site owner credits. */
setInterval(() => {
  if (S.token && !document.hidden && !hasLiveInbox()) refreshRooms();
}, 60_000);

/* Going away stops all background traffic; coming back catches up once. */
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { pauseRealtime(); return; }
  if (!S.token) return;
  resumeRealtime();
  refreshRooms();
  if (S.code) syncState();
});
setInterval(() => {
  if (!S.code) return;
  const cutoff = Date.now() - 6000;
  let changed = false;
  for (const [id] of S.typing) { /* server refresh clears stale entries */ }
  if (S.timedOutUntil && S.timedOutUntil <= Date.now()) { S.timedOutUntil = null; updateComposerState(); }
}, 5000);

async function boot() {
  const theme = store.get('theme', 'dark');
  document.documentElement.dataset.theme = theme;
  S.prefs = { ...S.prefs, ...store.get('prefs', {}) };
  applyPrefs();
  initAuth();
  wireUI();
  void warnIfOldAndroidApp();

  const token = store.get('token');
  if (token) {
    S.token = token;
    try {
      const res = await api('/api/me');
      await enterApp({ token, user: res.user, rooms: res.rooms, friends: res.friends });
      offerNotificationsOnce();
      return;
    } catch (err) {
      if (err.status === 401) {
        showAuth('Your session expired. Please sign in again.');
        return;
      }
      const snapshot = store.get('sessionSnapshot');
      if (snapshot?.user) {
        await enterApp({ token, ...snapshot });
        toast('Could not reach the server. Showing your saved chats.', 'err');
        offerNotificationsOnce();
        return;
      }
      showAuth('Could not reach the server. Your login is saved — try again when you are back online.', { keepSession: true });
      return;
    }
  }
  showAuth();
}

boot();
