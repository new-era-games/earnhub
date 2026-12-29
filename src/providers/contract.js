// Provider adapter contract.
//
// Every reward source is an adapter behind this interface. An adapter can
// describe itself, verify an inbound callback and turn it into one ledger
// event. It never writes to the database itself: the caller does that, after
// the adapter says the callback is genuine. That keeps the ledger rules in one
// place and makes a new provider a small, testable file.
//
// Adapter shape:
//   key            string   stable id, e.g. 'ads'
//   label          string   human name
//   note           string   one line about the provider's terms
//   creditKind     string   ledger kind posted on a verified event
//   isEnabled(config)        -> boolean; false unless the secret is configured
//   verify({ config, headers, body, query }) -> { ok, reason }   (no throwing)
//   parse({ config, body, query })           -> { eventId, externalUserId, amountCents }
//
// All adapters ship disabled. Enabling one requires a secret in the Worker
// environment; nothing in this repository can turn a provider on by itself.

const REQUIRED = ['key', 'label', 'creditKind', 'isEnabled', 'verify', 'parse'];

export function assertAdapter(adapter) {
  if (!adapter || typeof adapter !== 'object') throw new Error('Adapter must be an object');
  for (const field of REQUIRED) {
    if (!(field in adapter)) throw new Error(`Adapter ${adapter.key || '?'} is missing ${field}`);
  }
  if (adapter.isEnabled({})) {
    throw new Error(`Adapter ${adapter.key} must be disabled when no secret is configured`);
  }
  return adapter;
}
