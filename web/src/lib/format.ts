const CURRENCY_SYMBOLS: Record<string, string> = {
  NGN: '₦',
  USD: '$',
  GBP: '£',
  EUR: '€',
  GHS: 'GH₵',
  KES: 'KSh ',
  ZAR: 'R',
};

/**
 * Formats integer minor units (e.g. "1500000" kobo) into exact human-readable currency
 * using BigInt arithmetic — never floating-point division.
 */
export function formatMinorCurrency(
  amountMinor: string | number | bigint | null | undefined,
  currency = 'NGN',
): string {
  if (amountMinor === null || amountMinor === undefined || amountMinor === '') {
    return '—';
  }
  const raw = BigInt(amountMinor);
  const negative = raw < 0n;
  const abs = negative ? -raw : raw;
  const major = abs / 100n;
  const minor = abs % 100n;

  const majorFormatted = major
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const minorFormatted = minor.toString().padStart(2, '0');
  const code = currency.toUpperCase();
  const prefix = CURRENCY_SYMBOLS[code] ?? `${code} `;

  return `${negative ? '-' : ''}${prefix}${majorFormatted}.${minorFormatted}`;
}

export function formatUtcTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diffSec < 60) return `${Math.max(0, diffSec)}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}
