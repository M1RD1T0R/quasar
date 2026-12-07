import { body, fail, json } from './core.mjs';
import { verifyCallToken } from './push.mjs';
import { resolveCallAction } from './realtime.mjs';

export async function handle(req, ctx = {}) {
  const b = await body(req);
  const action = String(b.action || '').toLowerCase();
  if (!['decline', 'missed'].includes(action)) {
    return fail('Unknown call action.');
  }
  const claim = await verifyCallToken(b.token, b.callId, null, b.callerId);
  if (!claim) return fail('That call notification has expired.', 401);
  const handled = await resolveCallAction(claim, action);
  return json({ ok: handled });
}
