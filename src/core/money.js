// Money is always an integer number of minor units (cents). No floats anywhere.
export function assertIntegerCents(value, field = 'amount') {
  if (!Number.isInteger(value)) {
    throw new Error(`${field} must be an integer number of cents`);
  }
  return value;
}

export function formatMoney(cents, currency = 'USD') {
  assertIntegerCents(cents, 'cents');
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${sign}$${whole.toLocaleString('en-US')}.${frac} ${currency}`;
}

export function centsToDecimalString(cents) {
  assertIntegerCents(cents, 'cents');
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

export function decimalStringToCents(value) {
  const str = String(value).trim();
  if (!/^-?\d+(\.\d{1,2})?$/.test(str)) return null;
  const negative = str.startsWith('-');
  const [whole, frac = ''] = str.replace('-', '').split('.');
  const cents = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  return negative ? -cents : cents;
}
