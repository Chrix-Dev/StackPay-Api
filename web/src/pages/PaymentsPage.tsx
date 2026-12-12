import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { formatMinorCurrency, formatRelativeTime } from '../lib/format';
import { StatusBadge } from '../components/StatusBadge';
import { EmptyState, ErrorBanner, LoadingState } from '../components/States';

interface PaymentItem {
  id: string;
  providerReference: string;
  amountMinor: string;
  currency: string;
  providerStatus: string;
  applicationStatus: string;
  environment: string;
  customerEmailMasked: string | null;
  createdAt: string;
}

export function PaymentsPage() {
  const { activeWorkspace } = useAuth();
  const [providerStatus, setProviderStatus] = useState('');
  const [applicationStatus, setApplicationStatus] = useState('');
  const [environment, setEnvironment] = useState('');
  const [reference, setReference] = useState('');

  const params = new URLSearchParams();
  if (providerStatus) params.set('providerStatus', providerStatus);
  if (applicationStatus) params.set('applicationStatus', applicationStatus);
  if (environment) params.set('environment', environment);
  if (reference.trim()) params.set('reference', reference.trim());

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: [
      'payments',
      activeWorkspace?.id,
      providerStatus,
      applicationStatus,
      environment,
      reference,
    ],
    queryFn: () =>
      apiRequest<{ data: PaymentItem[]; meta: { hasMore: boolean; nextCursor: string | null } }>(
        `/api/v1/payments?${params.toString()}`,
      ),
    enabled: Boolean(activeWorkspace?.id),
  });

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Monitored Payments
        </h1>
        <p className="text-sm text-slate-500">
          Compare Paystack settlement status against your application fulfilment state side by side.
        </p>
      </div>

      <div className="flex flex-wrap gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <select
          value={environment}
          onChange={(e) => setEnvironment(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
        >
          <option value="">All Environments</option>
          <option value="LIVE">Live</option>
          <option value="TEST">Test</option>
        </select>
        <select
          value={providerStatus}
          onChange={(e) => setProviderStatus(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
        >
          <option value="">All Provider Statuses</option>
          <option value="SUCCEEDED">Succeeded</option>
          <option value="PENDING">Pending</option>
          <option value="FAILED">Failed</option>
          <option value="REVERSED">Reversed</option>
          <option value="ABANDONED">Abandoned</option>
        </select>
        <select
          value={applicationStatus}
          onChange={(e) => setApplicationStatus(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
        >
          <option value="">All App Statuses</option>
          <option value="FULFILLED">Fulfilled</option>
          <option value="FAILED">Failed</option>
          <option value="PENDING">Pending</option>
          <option value="EXPECTED">Expected</option>
          <option value="UNKNOWN">Unknown</option>
        </select>
        <input
          value={reference}
          onChange={(e) => setReference(e.target.value)}
          placeholder="Exact payment reference..."
          className="min-w-[220px] flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
        />
      </div>

      {isLoading ? (
        <LoadingState label="Loading payments..." />
      ) : error ? (
        <ErrorBanner
          message={error instanceof Error ? error.message : 'Failed to load payments'}
          onRetry={() => void refetch()}
        />
      ) : !data?.data.length ? (
        <EmptyState
          title="No monitored payments yet"
          description="Connect a Paystack account in Connections and trigger a sync or send a Paystack webhook to start observing transactions."
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-5 py-3">Reference</th>
                <th className="px-4 py-3">Amount</th>
                <th className="px-4 py-3">Provider Status</th>
                <th className="px-4 py-3">App Status</th>
                <th className="px-4 py-3">Env</th>
                <th className="px-4 py-3">Observed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.data.map((pay) => (
                <tr key={pay.id} className="hover:bg-slate-50">
                  <td className="px-5 py-3.5">
                    <Link
                      to={`/payments/${pay.id}`}
                      className="font-mono text-xs font-semibold text-indigo-700 hover:underline"
                    >
                      {pay.providerReference}
                    </Link>
                    {pay.customerEmailMasked && (
                      <div className="text-xs text-slate-400">
                        {pay.customerEmailMasked}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3.5 font-semibold text-slate-900">
                    {formatMinorCurrency(pay.amountMinor, pay.currency)}
                  </td>
                  <td className="px-4 py-3.5">
                    <StatusBadge value={pay.providerStatus} />
                  </td>
                  <td className="px-4 py-3.5">
                    <StatusBadge value={pay.applicationStatus} />
                  </td>
                  <td className="px-4 py-3.5">
                    <StatusBadge value={pay.environment} />
                  </td>
                  <td className="px-4 py-3.5 text-xs text-slate-500">
                    {formatRelativeTime(pay.createdAt)}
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
