import { body, fail, json, clientIp } from './core.mjs';
import { one } from './db.mjs';
import { verifyReplyToken } from './push.mjs';
import { activeBanFor, banMessage, banPayload } from './admin.mjs';
import * as msgs from './messages.mjs';

export async function handle(req, ctx = {}) {
  const b = await body(req);
  const claim = await verifyReplyToken(b.token, b.roomCode);
  if (!claim) return fail('That notification reply has expired.', 401);
  const text = String(b.body || '').trim();
  if (!text) return fail('Write something first.');

  const user = await one(
    'SELECT * FROM users WHERE id = $1 AND deleted_at IS NULL',
    [claim.userId]);
  if (!user) return fail('Please sign in again.', 401);

  const ip = clientIp(req, ctx);
  const ipBan = await activeBanFor(null, ip);
  if (ipBan) {
    return json({ error: banMessage(ipBan), banned: banPayload(ipBan) }, 403);
  }
  const userBan = await activeBanFor(user.id, ip);
  if (userBan) {
    return json({ error: banMessage(userBan), banned: banPayload(userBan) }, 403);
  }

  const fakeRequest = {
    text: async () => JSON.stringify({
      body: text,
      replyTo: claim.messageId || null,
    }),
  };
  return await msgs.sendMessage(fakeRequest, user, claim.roomCode);
}
