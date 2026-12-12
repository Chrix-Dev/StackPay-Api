import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { ErrorBanner, LoadingState } from '../components/States';

interface UsageResponse {
  plan: 'FREE' | 'STARTER' | 'GROWTH';
  periodStart: string;
  periodEnd: string;
  used: number;
  limit: number;
  remaining: number;
  percentUsed: number;
  billingMode: string;
}

const PLANS = [
  {
    name: 'FREE',
    allowance: '500 unique transactions / mo',
    features: ['Paystack Test & Live monitoring', 'Email discrepancy alerts', 'Payment timelines'],
  },
  {
    name: 'STARTER',
    allowance: '5,000 unique transactions / mo',
    features: ['Multi-member team RBAC', 'Priority reconciliation sweeps', 'Audit history'],
  },
  {
    name: 'GROWTH',
    allowance: '25,000 unique transactions / mo',
    features: ['Multiple Paystack accounts', 'Slack alerts (Phase 6)', 'Dedicated pilot support'],
  },
];

export function UsageBillingPage() {
  const { activeWorkspace } = useAuth();

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['dashboard-usage', activeWorkspace?.id],
    queryFn: () => apiRequest<UsageResponse>('/api/v1/dashboard/usage'),
    enabled: Boolean(activeWorkspace?.id),
  });

  if (isLoading) return <LoadingState label="Loading monthly usage..." />;
  if (error) {
    return (
      <ErrorBanner
        message={error instanceof Error ? error.message : 'Failed to load usage'}
        onRetry={() => void refetch()}
      />
    );
  }
  if (!data) return null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Usage & Billing
        </h1>
        <p className="text-sm text-slate-500">
          Usage counts unique provider transactions monitored per month—retries, duplicate webhooks, and polling never inflate usage.
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="text-xs font-semibold uppercase tracking-wider text-indigo-600">
              Current Plan: {data.plan}
            </span>
            <h2 className="mt-1 text-2xl font-bold text-slate-900">
              {data.used.toLocaleString()} / {data.limit.toLocaleString()}{' '}
              <span className="text-sm font-normal text-slate-500">
                unique transactions this month
              </span>
            </h2>
          </div>
          <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700">
            Pilot Phase — No live billing charged
          </span>
        </div>

        <div className="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className="h-full rounded-full bg-indigo-600 transition-all"
            style={{ width: `${data.percentUsed}%` }}
          />
        </div>
        <div className="mt-2 flex justify-between text-xs text-slate-500">
          <span>{data.percentUsed}% used</span>
          <span>{data.remaining.toLocaleString()} remaining this billing cycle</span>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        {PLANS.map((plan) => {
          const isCurrent = plan.name === data.plan;
          return (
            <div
              key={plan.name}
              className={`rounded-xl border p-5 shadow-sm ${
                isCurrent
                  ? 'border-indigo-500 bg-indigo-50/40'
                  : 'border-slate-200 bg-white'
              }`}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-slate-900">
                  {plan.name}
                </h3>
                {isCurrent && (
                  <span className="rounded-full bg-indigo-600 px-2.5 py-0.5 text-[11px] font-semibold text-white">
                    Active
                  </span>
                )}
              </div>
              <p className="mt-1 text-sm font-medium text-indigo-700">
                {plan.allowance}
              </p>
              <ul className="mt-4 space-y-1.5 text-xs text-slate-600">
                {plan.features.map((f) => (
                  <li key={f}>• {f}</li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </div>
  );
}
