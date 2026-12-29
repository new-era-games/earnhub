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
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  return request.headers.get('cf-connecting-ip')
    || request.headers.get('x-real-ip')
    || 'unknown';
}
