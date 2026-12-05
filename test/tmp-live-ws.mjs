import WebSocket from 'ws';
const B = 'https://quasar-chats.netlify.app';
const W = 'wss://quasar-chats.netlify.app/ws';
const j = async (p, { method = 'GET', token, body } = {}) => {
  const h = {}; if (token) h.Authorization = 'Bearer ' + token;
  if (body) h['Content-Type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
};
const s = Math.random().toString(36).slice(2, 8);
const A = 'wsa' + s, Bu = 'wsb' + s;
const a = (await j('/api/auth/signup', { method: 'POST', body: { username: A, password: 'probePass12345', displayName: 'Probe A' } })).data;
const b = (await j('/api/auth/signup', { method: 'POST', body: { username: Bu, password: 'probePass12345', displayName: 'Probe B' } })).data;
await j('/api/friends/request', { method: 'POST', token: a.token, body: { username: Bu } });
await j('/api/friends/accept', { method: 'POST', token: b.token, body: { username: A } });
const open = token => new Promise((res, rej) => {
  const ws = new WebSocket(`${W}?token=${encodeURIComponent(token)}`);
  const events = [];
  ws.on('message', m => { try { events.push(JSON.parse(String(m))); } catch {} });
  ws.on('open', () => res({ ws, events }));
  ws.on('error', rej);
});
const wait = (sock, pred, ms = 12000) => new Promise(res => {
  const t0 = Date.now();
  const tick = () => {
    const hit = sock.events.find(pred);
    if (hit) return res(hit);
    if (Date.now() - t0 > ms) return res(null);
    setTimeout(tick, 100);
  };
  tick();
});
try {
  const sa = await open(a.token), sb = await open(b.token);
  console.log('inbox sockets open  |  A:', !!sa, ' B:', !!sb);
  sa.ws.send(JSON.stringify({ type: 'call', action: 'invite', callId: 'liveprobe01', to: String(b.user.id) }));
  const ack = await wait(sa, e => e.type === 'call' && e.action === 'invited');
  const ring = await wait(sb, e => e.type === 'call' && e.action === 'invite');
  console.log('caller acked  |  ', !!ack);
  console.log('friend rings  |  ', !!ring, ring?.caller?.displayName || '');
  sb.ws.send(JSON.stringify({ type: 'call', action: 'accept', callId: 'liveprobe01', to: String(a.user.id) }));
  const accepted = await wait(sa, e => e.type === 'call' && e.action === 'accept');
  console.log('answer relayed  |  ', !!accepted);
  sa.ws.send(JSON.stringify({ type: 'call', action: 'signal', callId: 'liveprobe01', to: String(b.user.id), sdp: { type: 'offer', sdp: 'v=0 probe' } }));
  const sdp = await wait(sb, e => e.type === 'call' && e.action === 'signal');
  console.log('offer relayed  |  ', sdp?.sdp?.sdp === 'v=0 probe');
  sa.ws.send(JSON.stringify({ type: 'call', action: 'end', callId: 'liveprobe01', to: String(b.user.id) }));
  const end = await wait(sb, e => e.type === 'call' && e.action === 'end');
  console.log('hangup relayed  |  ', !!end);
  sa.ws.close(); sb.ws.close();
} catch (e) {
  console.log('socket error  |  ', String(e).slice(0, 160));
}
console.log('cleanup  |  ', (await j('/api/me/delete', { method: 'POST', token: a.token, body: { password: 'probePass12345' } })).status,
  (await j('/api/me/delete', { method: 'POST', token: b.token, body: { password: 'probePass12345' } })).status);
console.log('health  |  ', JSON.stringify((await j('/api/health')).data.users));
