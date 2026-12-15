/* QUASAR service worker.
 *
 * Rules that matter for a chat app:
 *  - NEVER cache /api/* or /ws. Those carry session tokens and private
 *    messages; caching them would leak one account's data into another's view
 *    and serve stale conversations.
 *  - Navigations are network-first, so a new deploy is picked up immediately.
 *  - Static files are cache-first. That is safe because VERSION is a hash of
 *    the files themselves, stamped by the build: a new deploy means a new
 *    cache, and the old one is deleted. It also means opening the app twice
 *    costs the site owner nothing the second time.
 */
const VERSION = 'quasar-7557303109a2';
const SHELL = [
  '/',
  '/styles.css?v=3.5.15',
  '/js/main.js?v=3.5.15',
  '/js/core.js?v=3.5.15',
  '/js/emoji.js?v=3.5.15',
  '/js/realtime.js?v=3.5.15',
  '/js/actions.js?v=3.5.15',
  '/js/messages.js?v=3.5.15',
  '/js/modals.js?v=3.5.15',
  '/js/panels.js?v=3.5.15',
  '/js/calls.js?v=3.5.15',
  '/js/audio-routing.js?v=3.5.15',
  '/js/voice.js?v=3.5.15',
  '/js/voice-messages.js?v=3.5.15',
  '/js/audio-player.js?v=3.5.15',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(VERSION)
      // addAll fails the whole install if one file 404s; add them individually.
      .then(cache => Promise.all(SHELL.map(u => cache.add(u).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const isPrivate = url =>
  url.pathname.startsWith('/api/') ||
  url.pathname.startsWith('/ws') ||
  url.pathname.startsWith('/.netlify/');

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (isPrivate(url)) return;                       // straight to the network

  // Navigations: network first, fall back to the cached shell when offline.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then(res => {
          if (res.ok) caches.open(VERSION).then(c => c.put('/', res.clone())).catch(() => {});
          return res;
        })
        .catch(() => caches.match(req).then(hit => hit || caches.match('/')))
    );
    return;
  }

  // Static assets: cache first. VERSION changes with the files, so this can
  // never serve stale code, and repeat visits use no bandwidth at all.
  event.respondWith(
    caches.match(req).then(hit => {
      if (hit) return hit;
      return fetch(req).then(res => {
        if (res.ok && res.type === 'basic') {
          caches.open(VERSION).then(c => c.put(req, res.clone())).catch(() => {});
        }
        return res;
      });
    })
  );
});

// Let the page trigger an immediate update after a deploy.
self.addEventListener('message', event => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});

/* ── notifications ────────────────────────────────────────────────────────
 * The server sends a push only when you do not have the app open. Tapping the
 * notification focuses an existing window if there is one.
 */
self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; }
  catch { data = { title: 'QUASAR', body: event.data ? event.data.text() : '' }; }
  const call = data.kind === 'call';
  const title = call && data.callerName ? `${data.callerName} is calling` : 'QUASAR';
  const mention = data.mention === true;
  event.waitUntil((async () => {
    // Group per conversation: a busy chat updates one notification instead of
    // stacking twenty of them, so repeated notifications do not pile up.
    const tag = data.tag || 'quasar';
    let count = 1;
    try {
      const existing = await self.registration.getNotifications({ tag });
      if (existing.length) count = (existing[0].data?.count || 1) + 1;
    } catch { /* getNotifications with a tag is not everywhere */ }
    await self.registration.showNotification(title, {
      body: data.body || '',
      icon: data.icon || '/icons/icon-192.png',
      badge: data.badge || '/icons/icon-192.png',
      tag,
      renotify: true,
      requireInteraction: mention || call,
      silent: false,
      timestamp: Date.now(),
      data: {
        url: data.url || '/',
        roomCode: data.roomCode || null,
        count,
        mention,
        kind: call ? 'call' : 'message',
        callId: data.callId || null,
        callerId: data.callerId || null,
        callerName: data.callerName || '',
        callerAvatar: data.callerAvatar || '',
        video: data.video === true || data.video === 'true',
        callToken: data.callToken || null,
      },
      actions: call
        ? [
          { action: 'answer', title: 'Answer' },
          { action: 'decline', title: 'Decline' },
        ]
        : data.roomCode
        ? [
          { action: 'reply', title: 'Reply', type: 'text', placeholder: 'Reply' },
          { action: 'open', title: 'Open' },
          { action: 'read', title: 'Mark as read' },
        ]
        : [],
    });
    // Keep the app icon badge in step where the platform supports it.
    try {
      if (self.navigator && 'setAppBadge' in self.navigator) {
        const all = await self.registration.getNotifications();
        const total = all.reduce((n, x) => n + (x.data?.count || 1), 0);
        await self.navigator.setAppBadge(total);
      }
    } catch { /* badge is optional */ }
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const info = event.notification.data || {};
  const url = info.url || '/';
  if (info.kind === 'call') {
    const action = event.action || 'open';
    event.waitUntil((async () => {
      if (action === 'decline') {
        try {
          await fetch('/api/push/call-action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              token: info.callToken,
              callId: info.callId,
              callerId: info.callerId,
              action: 'decline',
            }),
          });
        } catch { /* the call timeout will clean it up */ }
        return;
      }
      const targetUrl = new URL(url, self.location.origin);
      targetUrl.searchParams.set('_callAction', action === 'answer' ? 'accept' : 'open');
      if (info.callId) targetUrl.searchParams.set('_callId', info.callId);
      if (info.callerId) targetUrl.searchParams.set('_callCallerId', info.callerId);
      if (info.callerName) targetUrl.searchParams.set('_callName', info.callerName);
      if (info.callerAvatar) targetUrl.searchParams.set('_callAvatar', info.callerAvatar);
      if (info.callToken) targetUrl.searchParams.set('_callToken', info.callToken);
      if (info.video) targetUrl.searchParams.set('_callVideo', 'true');
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const target = all[0];
      if (target) {
        try { await target.navigate(targetUrl.href); } catch { /* older browsers */ }
        await target.focus();
      } else {
        await self.clients.openWindow(targetUrl.href);
      }
    })());
    return;
  }
  const markRead = event.action === 'read';
  const reply = typeof event.reply === 'string' ? event.reply.trim() : '';
  const sendReply = event.action === 'reply' && reply && info.roomCode && info.replyToken;
  event.waitUntil((async () => {
    if (sendReply) {
      try {
        await fetch('/api/push/native-reply', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token: info.replyToken,
            roomCode: info.roomCode,
            messageId: info.messageId || null,
            body: reply,
          }),
        });
      } catch { /* leave the notification closed rather than spamming errors */ }
      return;
    }
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    let target = null;
    for (const client of all) {
      if ('focus' in client) {
        target = client;
        if (!markRead) { try { await client.navigate(url); } catch { /* older browsers */ } }
        break;
      }
    }
    if (markRead) {
      // The worker has no session token, so the page does the authenticated call.
      if (target) target.postMessage({ type: 'quasar:mark-read', roomCode: info.roomCode });
      else target = await self.clients.openWindow(url);
    } else if (target) {
      await target.focus();
    } else {
      target = await self.clients.openWindow(url);
    }
    try {
      if (self.navigator && 'clearAppBadge' in self.navigator) {
        const left = await self.registration.getNotifications();
        if (!left.length) await self.navigator.clearAppBadge();
      }
    } catch { /* optional */ }
  })());
});
