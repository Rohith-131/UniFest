export function formatPaise(paise: number): string {
  const negative = paise < 0;
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  const formattedRupees = rupees.toLocaleString('en-IN');
  const suffix = rem === 0 ? '' : `.${rem.toString().padStart(2, '0')}`;
  return `${negative ? '-' : ''}₹${formattedRupees}${suffix}`;
}

export function formatPaiseExact(paise: number): string {
  const negative = paise < 0;
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  return `${negative ? '-' : ''}₹${rupees.toLocaleString('en-IN')}.${rem.toString().padStart(2, '0')}`;
}

export const SHORT_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export function normalizeShortCode(raw: string): string {
  return raw.replace(/[\s-]/g, '').toUpperCase();
}
