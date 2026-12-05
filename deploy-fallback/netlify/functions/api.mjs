/**
 * SERVERLESS FALLBACK — not active by default.
 *
 * Use this only if your Netlify account cannot run Netlify Server (for example
 * a legacy non-credit plan). It exposes the identical API as a Function; the
 * browser automatically falls back to polling because no WebSocket is available.
 *
 * To switch:
 *   1. mkdir -p netlify/functions
 *   2. cp deploy-fallback/netlify/functions/api.mjs netlify/functions/api.mjs
 *   3. rm -rf netlify/server
 *   4. delete the [server] block from netlify.toml
 *   5. redeploy
 *
 * See DEPLOY.md for the trade-offs.
 */
import { handle } from '../../../lib/api.mjs';

export default async (req, context) => handle(req, context);

export const config = {
  path: '/api/*',
};
