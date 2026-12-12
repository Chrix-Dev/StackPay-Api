const BADGE_STYLES: Record<string, string> = {
  // Severity
  CRITICAL: 'bg-rose-100 text-rose-800 border-rose-200',
  HIGH: 'bg-orange-100 text-orange-800 border-orange-200',
  MEDIUM: 'bg-amber-100 text-amber-800 border-amber-200',
  LOW: 'bg-slate-100 text-slate-700 border-slate-200',

  // Incident & Payment statuses
  OPEN: 'bg-rose-100 text-rose-800 border-rose-200',
  INVESTIGATING: 'bg-indigo-100 text-indigo-800 border-indigo-200',
  SNOOZED: 'bg-amber-100 text-amber-800 border-amber-200',
  RESOLVED: 'bg-emerald-100 text-emerald-800 border-emerald-200',

  SUCCEEDED: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  FULFILLED: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  FAILED: 'bg-rose-100 text-rose-800 border-rose-200',
  REVERSED: 'bg-purple-100 text-purple-800 border-purple-200',
  PENDING: 'bg-amber-100 text-amber-800 border-amber-200',
  EXPECTED: 'bg-sky-100 text-sky-800 border-sky-200',
  ABANDONED: 'bg-slate-100 text-slate-600 border-slate-200',
  UNKNOWN: 'bg-slate-100 text-slate-600 border-slate-200',

  // Connections & Deliveries
  ACTIVE: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  DEGRADED: 'bg-amber-100 text-amber-800 border-amber-200',
  INVALID_CREDENTIALS: 'bg-rose-100 text-rose-800 border-rose-200',
  DISABLED: 'bg-slate-100 text-slate-600 border-slate-200',
  SENT: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  SUPPRESSED: 'bg-slate-100 text-slate-600 border-slate-200',

  // Environments
  LIVE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  TEST: 'bg-indigo-50 text-indigo-700 border-indigo-200',
};

export function StatusBadge({ value }: { value: string }) {
  const normalized = value?.toUpperCase() ?? 'UNKNOWN';
  const classes =
    BADGE_STYLES[normalized] ?? 'bg-slate-100 text-slate-700 border-slate-200';
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium tracking-tight ${classes}`}
    >
      {normalized.replace(/_/g, ' ')}
    </span>
  );
}
