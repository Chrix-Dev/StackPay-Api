import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { formatMinorCurrency, formatRelativeTime } from '../lib/format';
import { StatusBadge } from '../components/StatusBadge';
import { EmptyState, ErrorBanner, LoadingState, SuccessBanner } from '../components/States';

interface IncidentItem {
  id: string;
  providerReference: string;
  type: string;
  severity: string;
  status: string;
  title: string;
  createdAt: string;
  payment?: {
    amountMinor: string;
    currency: string;
    providerStatus: string;
    applicationStatus: string;
  } | null;
}

export function IncidentsPage() {
  const { activeWorkspace } = useAuth();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState('');
  const [severity, setSeverity] = useState('');
  const [reference, setReference] = useState('');
  const [sweepMsg, setSweepMsg] = useState<string | null>(null);

  const queryParams = new URLSearchParams();
  if (status) queryParams.set('status', status);
  if (severity) queryParams.set('severity', severity);
  if (reference.trim()) queryParams.set('reference', reference.trim());

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['incidents', activeWorkspace?.id, status, severity, reference],
    queryFn: () =>
      apiRequest<{ data: IncidentItem[]; meta: { hasMore: boolean; nextCursor: string | null } }>(
        `/api/v1/incidents?${queryParams.toString()}`,
      ),
    enabled: Boolean(activeWorkspace?.id),
  });

  const runSweep = useMutation({
    mutationFn: () =>
      apiRequest<{ evaluatedPayments: number; incidentsOpened: number }>(
        '/api/v1/reconciliation/run',
        { method: 'POST' },
      ),
    onSuccess: (res) => {
      setSweepMsg(
        `Reconciliation sweep completed: evaluated ${res.evaluatedPayments} payment(s), opened ${res.incidentsOpened} new incident(s).`,
      );
      void queryClient.invalidateQueries({ queryKey: ['incidents'] });
      void queryClient.invalidateQueries({ queryKey: ['incidents-summary'] });
    },
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Discrepancy Incidents
          </h1>
          <p className="text-sm text-slate-500">
            Actionable mismatches between Paystack settlements and your application outcomes.
          </p>
        </div>
        {(activeWorkspace?.role === 'OWNER' || activeWorkspace?.role === 'ADMIN') && (
          <button
            onClick={() => runSweep.mutate()}
            disabled={runSweep.isPending}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${runSweep.isPending ? 'animate-spin' : ''}`} />
            {runSweep.isPending ? 'Running sweep...' : 'Run Reconciliation Sweep'}
          </button>
        )}
      </div>

      {sweepMsg && <SuccessBanner message={sweepMsg} />}

      {/* Filters */}
      <div className="flex flex-wrap gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
        >
          <option value="">All Statuses</option>
          <option value="OPEN">Open</option>
          <option value="INVESTIGATING">Investigating</option>
          <option value="SNOOZED">Snoozed</option>
          <option value="RESOLVED">Resolved</option>
        </select>
        <select
          value={severity}
          onChange={(e) => setSeverity(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
        >
          <option value="">All Severities</option>
          <option value="CRITICAL">Critical</option>
          <option value="HIGH">High</option>
          <option value="MEDIUM">Medium</option>
          <option value="LOW">Low</option>
        </select>
        <input
          value={reference}
          onChange={(e) => setReference(e.target.value)}
          placeholder="Filter by exact reference..."
          className="min-w-[220px] flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
        />
      </div>

      {isLoading ? (
        <LoadingState label="Loading incidents..." />
      ) : error ? (
        <ErrorBanner
          message={error instanceof Error ? error.message : 'Failed to load incidents'}
          onRetry={() => void refetch()}
        />
      ) : !data?.data.length ? (
        <EmptyState
          title="No incidents match these filters"
          description="When Paystack confirms a transaction that your application fails to fulfil (or amounts/currencies diverge), StackPay creates a deduplicated incident here."
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-5 py-3">Incident</th>
                <th className="px-4 py-3">Severity</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Amount</th>
                <th className="px-4 py-3">Opened</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.data.map((inc) => (
                <tr key={inc.id} className="hover:bg-slate-50">
                  <td className="px-5 py-3.5">
                    <Link
                      to={`/incidents/${inc.id}`}
                      className="font-medium text-indigo-700 hover:underline"
                    >
                      {inc.title}
                    </Link>
                    <div className="mt-0.5 font-mono text-xs text-slate-500">
                      {inc.providerReference} · {inc.type}
                    </div>
                  </td>
                  <td className="px-4 py-3.5">
                    <StatusBadge value={inc.severity} />
                  </td>
                  <td className="px-4 py-3.5">
                    <StatusBadge value={inc.status} />
                  </td>
                  <td className="px-4 py-3.5 font-medium text-slate-900">
                    {inc.payment
                      ? formatMinorCurrency(inc.payment.amountMinor, inc.payment.currency)
                      : '—'}
                  </td>
                  <td className="px-4 py-3.5 text-xs text-slate-500">
                    {formatRelativeTime(inc.createdAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
