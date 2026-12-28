/** Amounts are whole numbers of the smallest unit. No imports here, so the web page stays small. */

const digits = new Map<string, number>();
/** How many decimals a currency has: 2 for LKR, 0 for JPY, 3 for KWD. */
export function currencyDigits(currency: string): number {
  let found = digits.get(currency);
  if (found === undefined) {
    found =
      new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
        .maximumFractionDigits ?? 2;
    digits.set(currency, found);
  }
  return found;
}

/** `125050` in LKR as `1250.50`, for a form or another system. Works on digits, never on fractions. */
export function toDecimal(amount: number, currency: string): string {
  const decimals = currencyDigits(currency);
  const text = String(amount).padStart(decimals + 1, '0');
  return decimals ? `${text.slice(0, -decimals)}.${text.slice(-decimals)}` : text;
}

/** The other way round. Null when the text is not an amount in this currency. */
export function fromDecimal(text: string, currency: string): number | null {
  const [, whole, rest = ''] = /^(\d{1,12})(?:\.(\d*))?$/.exec(text.trim()) ?? [];
  if (whole === undefined) return null;
  const decimals = currencyDigits(currency);
  // Zeros after the smallest unit change nothing, such as in 100.00 JPY.
  if (/[^0]/.test(rest.slice(decimals))) return null;
  return Number(whole + rest.slice(0, decimals).padEnd(decimals, '0'));
}

/** A part of an amount, rounded to the nearest unit. `rate` is in hundredths of a percent. */
export const share = (amount: number, rate: number): number =>
  Number((BigInt(amount) * BigInt(rate) + 5000n) / 10000n);
