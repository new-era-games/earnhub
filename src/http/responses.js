export const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' };

export function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...headers } });
}

export function errorJson(error) {
  return json({ error: { code: error.code, message: error.message, details: error.details ?? null } }, error.status);
}

export async function readJson(request) {
  const text = await request.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    const { AppError } = await import('../core/errors.js');
    throw new AppError(400, 'BAD_REQUEST', 'Request body must be valid JSON');
  }
}

export function clientIp(request) {
  // Order matters, and it is a security control, not a detail.
  //
  // `cf-connecting-ip` is set by Cloudflare at the edge and cannot be set by a
  // client. `x-forwarded-for` CAN be sent by a client, so trusting its first
  // entry would let anyone mint a fresh identity for every request and walk
  // straight through the login limiter, the sign-up limiter and every IP-based
  // fraud record. It is therefore only a fallback, and then only its last entry
  // (the one the nearest proxy appended).
  const edge = request.headers.get('cf-connecting-ip');
  if (edge && edge.trim()) return edge.trim();
  const real = request.headers.get('x-real-ip');
  if (real && real.trim()) return real.trim();
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const parts = forwarded.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length) return parts[parts.length - 1];
  }
  return 'unknown';
}
