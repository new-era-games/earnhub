import { errors } from '../core/errors.js';

/**
 * Email transport.
 *
 * There is deliberately no fake delivery path: with no provider configured,
 * every send throws 503 EMAIL_NOT_CONFIGURED and the caller reports that the
 * feature needs credentials. `transport: 'memory'` exists for tests only.
 *
 * The provider path is written to be boring and predictable under failure:
 *   - a bounded timeout, so a hung provider cannot hold a request open;
 *   - retries only where a retry can help (network error, 408, 425, 429, 5xx),
 *     never on a 4xx that will refuse the same message again;
 *   - Retry-After is honoured, capped, so a provider cannot park the Worker;
 *   - the API key never appears in an error, a log line or a response body, and
 *     a provider message that echoes it is redacted before it is thrown.
 */

const RETRYABLE_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504]);
const MAX_PROVIDER_MESSAGE = 200;

/** Replace the configured secret wherever it appears in a string. */
export function redactSecret(text, secret) {
  const raw = String(text ?? '');
  const key = String(secret ?? '');
  if (!key) return raw;
  return raw.split(key).join('[redacted]');
}

function boundedMessage(value, secret) {
  if (typeof value !== 'string' || !value.trim()) return null;
  return redactSecret(value, secret).slice(0, MAX_PROVIDER_MESSAGE);
}

function sleep(ms) {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

function retryAfterMs(headers) {
  const raw = headers?.get?.('retry-after');
  if (!raw) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 2000);
  const date = Date.parse(raw);
  if (Number.isFinite(date)) return Math.min(Math.max(0, date - Date.now()), 2000);
  return null;
}

export function createEmailService(config) {
  const sent = [];
  const transport = config.email.transport;
  const timeoutMs = Number(config.email.timeoutMs ?? 10000);
  const maxAttempts = Math.max(1, Number(config.email.maxAttempts ?? 3));
  const retryBaseMs = Math.max(0, Number(config.email.retryBaseMs ?? 500));

  /**
   * Brevo's transactional endpoint. It exists here for one reason: a verified
   * single sender address can be used without owning a domain, which is the only
   * zero-cost route to a real user's inbox. Deliverability is weaker than a
   * domain-authenticated sender, and the caller is expected to know that.
   */
  async function postBrevo({ payload, idempotencyKey }) {
    const key = config.email.apiKey;
    const from = String(config.email.from || '');
    const match = from.match(/^\s*(.*?)\s*<([^>]+)>\s*$/) || [null, '', from.trim()];
    const sender = { email: match[2], ...(match[1] ? { name: match[1] } : {}) };
    let last = { code: 'EMAIL_SEND_FAILED', status: 0, retryable: true, providerMessage: null };
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      let res;
      try {
        res = await fetch('https://api.brevo.com/v3/smtp/email', {
          method: 'POST',
          headers: {
            'api-key': key,
            'content-type': 'application/json',
            accept: 'application/json',
            ...(idempotencyKey ? { 'x-mailin-custom': String(idempotencyKey).slice(0, 200) } : {}),
          },
          body: JSON.stringify({
            sender,
            to: payload.to.map((address) => ({ email: address })),
            subject: payload.subject,
            textContent: payload.text,
            ...(payload.html ? { htmlContent: payload.html } : {}),
          }),
          signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined,
        });
      } catch (err) {
        last = {
          code: 'EMAIL_TRANSPORT_ERROR',
          status: 0,
          retryable: true,
          providerMessage: boundedMessage(err?.name === 'TimeoutError' ? 'timed out' : err?.message, key),
          attempts: attempt,
        };
        if (attempt < maxAttempts) await sleep(retryBaseMs * attempt);
        continue;
      }
      const body = await res.json().catch(() => ({}));
      if (res.ok) return { ok: true, id: body?.messageId ?? null, attempts: attempt };
      last = {
        code: 'EMAIL_SEND_FAILED',
        status: res.status,
        retryable: RETRYABLE_STATUS.has(res.status),
        providerMessage: boundedMessage(body?.message ?? body?.error?.message, key),
        attempts: attempt,
      };
      if (!last.retryable) break;
      if (attempt < maxAttempts) {
        const wait = retryAfterMs(res.headers) ?? retryBaseMs * attempt;
        await sleep(wait);
      }
    }
    return { ok: false, ...last };
  }

  async function postResend({ payload, idempotencyKey }) {
    const key = config.email.apiKey;
    let last = { code: 'EMAIL_SEND_FAILED', status: 0, retryable: true, providerMessage: null };
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      let res;
      try {
        res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            authorization: `Bearer ${key}`,
            'content-type': 'application/json',
            ...(idempotencyKey ? { 'idempotency-key': String(idempotencyKey) } : {}),
          },
          body: JSON.stringify(payload),
          signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined,
        });
      } catch (err) {
        // A network error or the timeout: the message was not accepted, so a
        // retry is safe and is the only thing that can help.
        last = {
          code: 'EMAIL_TRANSPORT_ERROR',
          status: 0,
          retryable: true,
          providerMessage: boundedMessage(err?.name === 'TimeoutError' ? 'timed out' : err?.message, key),
          attempts: attempt,
        };
        if (attempt < maxAttempts) await sleep(retryBaseMs * attempt);
        continue;
      }

      const body = await res.json().catch(() => ({}));
      if (res.ok) return { ok: true, id: body?.id ?? null, attempts: attempt };

      last = {
        code: 'EMAIL_SEND_FAILED',
        status: res.status,
        retryable: RETRYABLE_STATUS.has(res.status),
        providerMessage: boundedMessage(body?.message ?? body?.error?.message, key),
        attempts: attempt,
      };
      if (!last.retryable) break;
      if (attempt < maxAttempts) {
        const wait = retryAfterMs(res.headers) ?? retryBaseMs * attempt;
        await sleep(wait);
      }
    }
    throw errors.unavailable(
      last.code,
      last.code === 'EMAIL_TRANSPORT_ERROR'
        ? 'The email provider could not be reached. Nothing was delivered.'
        : 'The email provider refused the message. Nothing was delivered.',
      {
        status: last.status || null,
        attempts: last.attempts ?? maxAttempts,
        retryable: Boolean(last.retryable),
        providerMessage: last.providerMessage,
      },
    );
  }

  return {
    get configured() {
      return transport !== 'none';
    },
    get outbox() {
      return sent;
    },
    async send({ to, subject, text, html = null, idempotencyKey = null }) {
      if (transport === 'none') {
        throw errors.unavailable(
          'EMAIL_NOT_CONFIGURED',
          'No email provider is configured, so no message was sent. Add an email provider (API key + verified sender) to enable this.',
          { feature: 'email' },
        );
      }
      if (transport === 'memory') {
        sent.push({ to, subject, text, html, at: new Date().toISOString() });
        return { delivered: false, queued: true, transport };
      }
      if (transport === 'resend') {
        // Resend has a free tier with no card. Only an API key and a verified
        // sender are needed; without both, nothing is sent and the caller is told.
        if (!config.email.apiKey) {
          throw errors.unavailable('EMAIL_NOT_CONFIGURED',
            'No email provider key is configured, so no message was sent.', { feature: 'email' });
        }
        const payload = {
          from: config.email.from,
          to: [to],
          subject,
          text,
          ...(html ? { html } : {}),
        };
        const result = await postResend({ payload, idempotencyKey });
        sent.push({
          to, subject, text, html, at: new Date().toISOString(),
          id: result.id, attempts: result.attempts,
        });
        return { delivered: true, transport, id: result.id, attempts: result.attempts };
      }
      if (transport === 'brevo') {
        // Same shape as Resend, different trade: no domain needed, a verified
        // sender address instead, and a lower reputation ceiling.
        if (!config.email.apiKey) {
          throw errors.unavailable('EMAIL_NOT_CONFIGURED',
            'No email provider key is configured, so no message was sent.', { feature: 'email' });
        }
        const payload = { from: config.email.from, to: [to], subject, text, ...(html ? { html } : {}) };
        const result = await postBrevo({ payload, idempotencyKey });
        if (!result.ok) {
          throw errors.unavailable('EMAIL_TRANSPORT_ERROR',
            `The email provider refused the message (${result.status || 'network'}). Nothing was delivered.`,
            { status: result.status, attempts: result.attempts, providerMessage: result.providerMessage });
        }
        sent.push({
          to, subject, text, html, at: new Date().toISOString(),
          id: result.id, attempts: result.attempts,
        });
        return { delivered: true, transport, id: result.id, attempts: result.attempts };
      }
      throw errors.unavailable('EMAIL_TRANSPORT_UNKNOWN', `Unknown email transport: ${transport}`);
    },
  };
}
