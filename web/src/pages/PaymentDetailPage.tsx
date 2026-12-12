import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatMinorCurrency, formatUtcTimestamp } from '../lib/format';
import { StatusBadge } from '../components/StatusBadge';
import { ErrorBanner, LoadingState } from '../components/States';

interface PaymentDetail {
  id: string;
  providerReference: string;
  providerTransactionId: string | null;
  provider: string;
  environment: string;
  amountMinor: string;
  currency: string;
  providerStatus: string;
  applicationStatus: string;
  customerEmailMasked: string | null;
  channel: string | null;
  paidAt: string | null;
  firstSeenAt: string;
  lastProviderCheckedAt: string | null;
  timelineEvents: Array<{
    id: string;
    source: string;
    eventType: string;
    summary: string;
    occurredAt: string;
  }>;
  incidents: Array<{
    id: string;
    type: string;
    severity: string;
    status: string;
    title: string;
    createdAt: string;
  }>;
  outcomes: Array<{
    id: string;
    status: string;
    fulfilledAmountMinor: string | null;
    currency: string | null;
    failureReason: string | null;
    occurredAt: string;
  }>;
}

export function PaymentDetailPage() {
  const { id } = useParams<{ id: string }>();

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['payment-detail', id],
    queryFn: () => apiRequest<PaymentDetail>(`/api/v1/payments/${id}`),
    enabled: Boolean(id),
  });

  if (isLoading) return <LoadingState label="Loading payment timeline..." />;
  if (error) {
    return (
      <ErrorBanner
        message={error instanceof Error ? error.message : 'Failed to load payment'}
        onRetry={() => void refetch()}
      />
    );
  }
  if (!data) return null;

  return (
    <div className="space-y-6">
      <Link
        to="/payments"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to Payments
      </Link>

      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <StatusBadge value={data.environment} />
              <span className="text-xs font-medium text-slate-500">
                {data.provider}
              </span>
            </div>
            <h1 className="mt-2 font-mono text-xl font-bold text-slate-900">
              {data.providerReference}
            </h1>
          </div>
          <div className="text-right">
            <div className="text-2xl font-bold text-slate-900">
              {formatMinorCurrency(data.amountMinor, data.currency)}
            </div>
            <div className="mt-1 flex justify-end gap-2">
              <StatusBadge value={data.providerStatus} />
              <StatusBadge value={data.applicationStatus} />
            </div>
          </div>
        </div>

        <div className="mt-5 grid gap-4 border-t border-slate-100 pt-4 text-xs sm:grid-cols-4">
          <div>
            <span className="text-slate-500">Customer</span>
            <div className="mt-0.5 text-slate-900">
              {data.customerEmailMasked ?? '—'}
            </div>
          </div>
          <div>
            <span className="text-slate-500">Channel</span>
            <div className="mt-0.5 capitalize text-slate-900">
              {data.channel ?? '—'}
            </div>
          </div>
          <div>
            <span className="text-slate-500">Paid At</span>
            <div className="mt-0.5 text-slate-900">
              {formatUtcTimestamp(data.paidAt)}
            </div>
          </div>
          <div>
            <span className="text-slate-500">Last Provider Check</span>
            <div className="mt-0.5 text-slate-900">
              {formatUtcTimestamp(data.lastProviderCheckedAt)}
            </div>
          </div>
        </div>
      </div>

      {/* Linked Incidents */}
      {data.incidents.length > 0 && (
        <section className="rounded-xl border border-rose-200 bg-white p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-900">
            Linked Discrepancy Incidents
          </h2>
          <ul className="mt-3 divide-y divide-slate-100">
            {data.incidents.map((inc) => (
              <li
                key={inc.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5"
              >
                <Link
                  to={`/incidents/${inc.id}`}
                  className="text-sm font-medium text-indigo-700 hover:underline"
                >
                  {inc.title}
                </Link>
                <div className="flex items-center gap-2">
                  <StatusBadge value={inc.severity} />
                  <StatusBadge value={inc.status} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Ordered Timeline */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-900">
          Ordered Observation Timeline
        </h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Every observation across Paystack webhooks, polling, merchant outcomes, discrepancy detection, and operator actions.
        </p>
        <ol className="mt-5 space-y-5 border-l-2 border-slate-200 pl-5">
          {data.timelineEvents.map((evt) => (
            <li key={evt.id} className="relative">
              <span className="absolute -left-[25px] top-1.5 h-2.5 w-2.5 rounded-full bg-indigo-600 ring-4 ring-white" />
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge value={evt.source} />
                <span className="font-mono text-xs text-slate-500">
                  {evt.eventType}
                </span>
                <span className="text-xs text-slate-400">
                  {formatUtcTimestamp(evt.occurredAt)}
                </span>
              </div>
              <p className="mt-1 text-sm text-slate-800">{evt.summary}</p>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
