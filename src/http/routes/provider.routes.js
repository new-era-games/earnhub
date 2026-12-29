import { json, clientIp } from '../responses.js';
import { handleProviderCallback } from '../../services/providers.js';
import { handleCpxPostback } from '../../services/cpx.js';
import { handleBitLabsPostback } from '../../services/bitlabs.js';

export function registerProviderRoutes(router, ctx) {
  // CPX Research S2S postback: signed hash, idempotent per trans_id.
  const cpxHandler = async (request, { ip }) => {
    const url = new URL(request.url);
    const params = Object.fromEntries(url.searchParams.entries());
    if (request.method === 'POST') {
      const contentType = request.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        Object.assign(params, await request.json().catch(() => ({})));
      } else {
        const text = await request.text();
        Object.assign(params, Object.fromEntries(new URLSearchParams(text).entries()));
      }
    }
    return json(await handleCpxPostback(ctx, params, ip));
  };
  router.get('/api/providers/cpx/postback', cpxHandler);
  router.post('/api/providers/cpx/postback', cpxHandler);

  // BitLabs: HMAC-SHA1 over the exact callback URL, without the &hash= value.
  // BitLabs documents GET; POST is accepted for the same payload shape.
  const bitlabsHandler = async (request, { ip }) => {
    const url = new URL(request.url);
    const query = Object.fromEntries(url.searchParams.entries());
    if (request.method === 'POST') {
      const contentType = request.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        Object.assign(query, await request.json().catch(() => ({})));
      } else {
        const text = await request.text();
        Object.assign(query, Object.fromEntries(new URLSearchParams(text).entries()));
      }
    }
    // The signature covers the URL exactly as BitLabs sent it.
    return json(await handleBitLabsPostback(ctx, { rawUrl: request.url, query, ip }));
  };
  router.get('/api/providers/bitlabs/postback', bitlabsHandler);
  router.post('/api/providers/bitlabs/postback', bitlabsHandler);

  // Signed server-to-server callbacks only. No signature, no credit.
  router.post('/api/providers/:provider/callback', async (request, { params }) => {
    const rawBody = await request.text();
    const signature = request.headers.get('x-earnhub-signature') || '';
    const result = await handleProviderCallback({ ...ctx, ip: clientIp(request) }, params.provider, rawBody, signature);
    return json(result);
  });
}
