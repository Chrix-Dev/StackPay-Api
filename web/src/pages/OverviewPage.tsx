import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, CreditCard, Plug, ArrowRight } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { formatMinorCurrency, formatRelativeTime } from '../lib/format';
import { StatusBadge } from '../components/StatusBadge';
import { EmptyState, ErrorBanner, LoadingState } from '../components/States';

interface OverviewResponse {
  incidents: {
    open: number;
    investigating: number;
    snoozed: number;
    resolved: number;
    activeTotal: number;
    criticalActive: number;
    highActive: number;
  };
  payments: {
    totalMonitored: number;
    monitoredThisMonth: number;
    succeeded: number;
    paidNotFulfilled: number;
  };
  connections: {
    counts: {
      total: number;
      active: number;
      degraded: number;
      invalidCredentials: number;
      disabled: number;
    };
    items: Array<{
      id: string;
      label: string;
      provider: string;
      environment: string;
      status: string;
      secretLast4: string;
      lastSyncedAt: string | null;
    }>;
  };
  recentIncidents: Array<{
    id: string;
    providerReference: string;
    type: string;
    severity: string;
    status: string;
    title: string;
    createdAt: string;
  }>;
  recentPayments: Array<{
    id: string;
    providerReference: string;
    amountMinor: string;
    currency: string;
    providerStatus: string;
    applicationStatus: string;
    environment: string;
    createdAt: string;
  }>;
}

export function OverviewPage() {
  const { activeWorkspace } = useAuth();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['dashboard-overview', activeWorkspace?.id],
    queryFn: () => apiRequest<OverviewResponse>('/api/v1/dashboard/overview'),
    enabled: Boolean(activeWorkspace?.id),
  });

  if (isLoading) return <LoadingState label="Loading workspace overview..." />;
  if (error) {
    return (
      <ErrorBanner
        message={error instanceof Error ? error.message : 'Failed to load overview'}
        onRetry={() => void refetch()}
      />
    );
  }
  if (!data) return null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Operations Overview
          </h1>
          <p className="text-sm text-slate-500">
            Real-time reconciliation health between Paystack and your application.
          </p>
        </div>
        <Link
          to="/connections"
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
        >
          <Plug className="h-4 w-4" />
          Manage Paystack Connections
        </Link>
      </div>

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Active Incidents</span>
            <AlertTriangle className="h-4 w-4 text-rose-500" />
          </div>
          <div className="mt-2 text-3xl font-bold text-slate-900">
            {data.incidents.activeTotal}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {data.incidents.criticalActive} critical · {data.incidents.highActive} high
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Paid, Not Fulfilled</span>
            <AlertTriangle className="h-4 w-4 text-amber-500" />
          </div>
          <div className="mt-2 text-3xl font-bold text-slate-900">
            {data.payments.paidNotFulfilled}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Provider succeeded without fulfilment
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Monitored This Month</span>
            <CreditCard className="h-4 w-4 text-indigo-500" />
          </div>
          <div className="mt-2 text-3xl font-bold text-slate-900">
            {data.payments.monitoredThisMonth.toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {data.payments.totalMonitored.toLocaleString()} total tracked
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Connection Health</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 text-3xl font-bold text-slate-900">
            {data.connections.counts.active}/{data.connections.counts.total}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {data.connections.counts.degraded + data.connections.counts.invalidCredentials}{' '}
            requiring attention
          </div>
        </div>
      </div>

      {/* Onboarding CTA if no connections yet */}
      {data.connections.counts.total === 0 && (
        <EmptyState
          title="Connect your first Paystack account"
          description="Add a read-only Paystack test or live secret key so StackPay can begin polling transactions and detecting fulfilment gaps."
          action={
            <Link
              to="/connections"
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
            >
              Connect Paystack <ArrowRight className="h-4 w-4" />
            </Link>
          }
        />
      )}

      {/* Two-column operational queues */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <h2 className="text-sm font-semibold text-slate-900">
              Active Discrepancy Incidents
            </h2>
            <Link
              to="/incidents"
              className="text-xs font-medium text-indigo-600 hover:underline"
            >
              View all
            </Link>
          </div>
          {data.recentIncidents.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-500">
              No active discrepancies right now.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.recentIncidents.map((inc) => (
                <li key={inc.id} className="px-5 py-3.5 hover:bg-slate-50">
                  <Link to={`/incidents/${inc.id}`} className="block">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium text-slate-900">
                        {inc.title}
                      </span>
                      <StatusBadge value={inc.severity} />
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono">{inc.providerReference}</span>
                      <span>·</span>
                      <StatusBadge value={inc.status} />
                      <span>·</span>
                      <span>{formatRelativeTime(inc.createdAt)}</span>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <h2 className="text-sm font-semibold text-slate-900">
              Recent Monitored Payments
            </h2>
            <Link
              to="/payments"
              className="text-xs font-medium text-indigo-600 hover:underline"
            >
              View all
            </Link>
          </div>
          {data.recentPayments.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-500">
              No provider transactions ingested yet.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.recentPayments.map((pay) => (
                <li key={pay.id} className="px-5 py-3.5 hover:bg-slate-50">
                  <Link to={`/payments/${pay.id}`} className="block">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-semibold text-slate-800">
                        {pay.providerReference}
                      </span>
                      <span className="text-sm font-semibold text-slate-900">
                        {formatMinorCurrency(pay.amountMinor, pay.currency)}
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span>Provider:</span>
                      <StatusBadge value={pay.providerStatus} />
                      <span>App:</span>
                      <StatusBadge value={pay.applicationStatus} />
                      <span className="ml-auto">
                        {formatRelativeTime(pay.createdAt)}
                      </span>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
