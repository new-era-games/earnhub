import { errors } from '../core/errors.js';

/**
 * Email transport.
 *
 * There is deliberately no fake delivery path: with no provider configured,
 * every send throws 503 EMAIL_NOT_CONFIGURED and the caller reports that the
 * feature needs credentials. `transport: 'memory'` exists for tests only.
 */
export function createEmailService(config) {
  const sent = [];
  const transport = config.email.transport;

  return {
    get configured() {
      return transport !== 'none';
    },
    get outbox() {
      return sent;
    },
    async send({ to, subject, text, html = null }) {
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
        const key = config.email.apiKey;
        if (!key) {
          throw errors.unavailable('EMAIL_NOT_CONFIGURED',
            'No email provider key is configured, so no message was sent.', { feature: 'email' });
        }
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
          body: JSON.stringify({ from: config.email.from, to: [to], subject, text, ...(html ? { html } : {}) }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw errors.unavailable('EMAIL_SEND_FAILED',
            'The email provider refused the message. Nothing was delivered.', { status: res.status });
        }
        sent.push({ to, subject, text, html, at: new Date().toISOString(), id: body.id ?? null });
        return { delivered: true, transport, id: body.id ?? null };
      }
      throw errors.unavailable('EMAIL_TRANSPORT_UNKNOWN', `Unknown email transport: ${transport}`);
    },
  };
}
