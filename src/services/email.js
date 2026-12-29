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
    async send({ to, subject, text }) {
      if (transport === 'none') {
        throw errors.unavailable(
          'EMAIL_NOT_CONFIGURED',
          'No email provider is configured, so no message was sent. Add an email provider (API key + verified sender) to enable this.',
          { feature: 'email' },
        );
      }
      if (transport === 'memory') {
        sent.push({ to, subject, text, at: new Date().toISOString() });
        return { delivered: false, queued: true, transport };
      }
      throw errors.unavailable('EMAIL_TRANSPORT_UNKNOWN', `Unknown email transport: ${transport}`);
    },
  };
}
