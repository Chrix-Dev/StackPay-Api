import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, Clock, Search, ShieldAlert } from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { formatMinorCurrency, formatUtcTimestamp } from '../lib/format';
import { StatusBadge } from '../components/StatusBadge';
import { ErrorBanner, LoadingState, SuccessBanner } from '../components/States';

interface IncidentDetail {
  id: string;
  paymentId: string | null;
  providerReference: string;
  type: string;
  severity: string;
  status: string;
  title: string;
  description: string;
  evidence: Record<string, any>;
  snoozedUntil: string | null;
  resolutionNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
  assignedTo?: { id: string; email: string; firstName: string; lastName: string } | null;
  payment?: {
    id: string;
    amountMinor: string;
    currency: string;
    providerStatus: string;
    applicationStatus: string;
    timelineEvents?: Array<{
      id: string;
      source: string;
      eventType: string;
      summary: string;
      occurredAt: string;
    }>;
  } | null;
}

export function IncidentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { activeWorkspace } = useAuth();
  const isAdmin =
    activeWorkspace?.role === 'OWNER' || activeWorkspace?.role === 'ADMIN';
  const queryClient = useQueryClient();
  const [resolutionNote, setResolutionNote] = useState('');
  const [snoozeHours, setSnoozeHours] = useState('2');
  const [selectedWebhookId, setSelectedWebhookId] = useState('');
  const [recoveryReason, setRecoveryReason] = useState('');
  const [feedback, setFeedback] = useState<{ ok?: string; err?: string }>({});

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['incident-detail', id],
    queryFn: () => apiRequest<IncidentDetail>(`/api/v1/incidents/${id}`),
    enabled: Boolean(id),
  });

  const { data: webhooks } = useQuery({
    queryKey: ['webhooks', activeWorkspace?.id],
    queryFn: () =>
      apiRequest<Array<{ id: string; url: string; description: string | null; isActive: boolean }>>(
        '/api/v1/webhooks',
      ),
    enabled: Boolean(activeWorkspace?.id && isAdmin),
  });

  const { data: recoveryHistory } = useQuery({
    queryKey: ['incident-recovery', id],
    queryFn: () =>
      apiRequest<
        Array<{
          id: string;
          eventId: string;
          status: string;
          reason: string;
          rejectionReason: string | null;
          httpStatusCode: number | null;
          createdAt: string;
        }>
      >(`/api/v1/incidents/${id}/recovery`),
    enabled: Boolean(id),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['incident-detail', id] });
    void queryClient.invalidateQueries({ queryKey: ['incident-recovery', id] });
    void queryClient.invalidateQueries({ queryKey: ['incidents'] });
    void queryClient.invalidateQueries({ queryKey: ['incidents-summary'] });
  };

  const recoveryMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ eventId: string; status: string }>(
        `/api/v1/incidents/${id}/recovery`,
        {
          method: 'POST',
          body: { webhookId: selectedWebhookId, reason: recoveryReason },
        },
      ),
    onSuccess: (res) => {
      setRecoveryReason('');
      setFeedback({
        ok: `Safe recovery ${res.status} (stable eventId: ${res.eventId}).`,
      });
      invalidate();
    },
    onError: (e) =>
      setFeedback({
        err: e instanceof ApiError ? e.message : 'Recovery check failed',
      }),
  });

  const investigateMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/api/v1/incidents/${id}/investigate`, { method: 'PATCH' }),
    onSuccess: () => {
      setFeedback({ ok: 'Incident marked as INVESTIGATING.' });
      invalidate();
    },
    onError: (e) =>
      setFeedback({ err: e instanceof ApiError ? e.message : 'Action failed' }),
  });

  const snoozeMutation = useMutation({
    mutationFn: () => {
      const hours = Math.max(1, Number(snoozeHours) || 2);
      const snoozedUntil = new Date(Date.now() + hours * 3600 * 1000).toISOString();
      return apiRequest(`/api/v1/incidents/${id}/snooze`, {
        method: 'PATCH',
        body: { snoozedUntil },
      });
    },
    onSuccess: () => {
      setFeedback({ ok: `Incident snoozed for ${snoozeHours} hour(s).` });
      invalidate();
    },
    onError: (e) =>
      setFeedback({ err: e instanceof ApiError ? e.message : 'Snooze failed' }),
  });

  const resolveMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/api/v1/incidents/${id}/resolve`, {
        method: 'PATCH',
        body: { resolutionNote },
      }),
    onSuccess: () => {
      setResolutionNote('');
      setFeedback({ ok: 'Incident marked as RESOLVED.' });
      invalidate();
    },
    onError: (e) =>
      setFeedback({ err: e instanceof ApiError ? e.message : 'Resolve failed' }),
  });

  if (isLoading) return <LoadingState label="Loading incident detail..." />;
  if (error) {
    return (
      <ErrorBanner
        message={error instanceof Error ? error.message : 'Failed to load incident'}
        onRetry={() => void refetch()}
      />
    );
  }
  if (!data) return null;

  return (
    <div className="space-y-6">
      <Link
        to="/incidents"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to Incidents
      </Link>

      {feedback.err && <ErrorBanner message={feedback.err} />}
      {feedback.ok && <SuccessBanner message={feedback.ok} />}

      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge value={data.severity} />
              <StatusBadge value={data.status} />
              <span className="font-mono text-xs text-slate-500">
                {data.type}
              </span>
            </div>
            <h1 className="mt-2 text-xl font-bold text-slate-900">
              {data.title}
            </h1>
            <p className="mt-1 text-sm text-slate-600">{data.description}</p>
          </div>
          {data.paymentId && (
            <Link
              to={`/payments/${data.paymentId}`}
              className="rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
            >
              Inspect Payment Record
            </Link>
          )}
        </div>

        <div className="mt-5 grid gap-4 border-t border-slate-100 pt-4 text-xs sm:grid-cols-4">
          <div>
            <span className="text-slate-500">Reference</span>
            <div className="mt-0.5 font-mono font-semibold text-slate-900">
              {data.providerReference}
            </div>
          </div>
          <div>
            <span className="text-slate-500">Amount</span>
            <div className="mt-0.5 font-semibold text-slate-900">
              {data.payment
                ? formatMinorCurrency(data.payment.amountMinor, data.payment.currency)
                : '—'}
            </div>
          </div>
          <div>
            <span className="text-slate-500">Opened</span>
            <div className="mt-0.5 text-slate-900">
              {formatUtcTimestamp(data.createdAt)}
            </div>
          </div>
          <div>
            <span className="text-slate-500">Assignee</span>
            <div className="mt-0.5 text-slate-900">
              {data.assignedTo
                ? `${data.assignedTo.firstName} ${data.assignedTo.lastName}`
                : 'Unassigned'}
            </div>
          </div>
        </div>
      </div>

      {/* Actions */}
      {data.status !== 'RESOLVED' && (
        <div className="grid gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm lg:grid-cols-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Investigate</h2>
            <p className="mt-1 text-xs text-slate-500">
              Claim this incident and signal to your team that review is underway.
            </p>
            <button
              onClick={() => investigateMutation.mutate()}
              disabled={investigateMutation.isPending}
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              <Search className="h-3.5 w-3.5" />
              Mark Investigating
            </button>
          </div>

          <div>
            <h2 className="text-sm font-semibold text-slate-900">Snooze</h2>
            <p className="mt-1 text-xs text-slate-500">
              Temporarily silence while waiting on downstream confirmation.
            </p>
            <div className="mt-3 flex gap-2">
              <select
                value={snoozeHours}
                onChange={(e) => setSnoozeHours(e.target.value)}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              >
                <option value="1">1 hour</option>
                <option value="2">2 hours</option>
                <option value="6">6 hours</option>
                <option value="24">24 hours</option>
              </select>
              <button
                onClick={() => snoozeMutation.mutate()}
                disabled={snoozeMutation.isPending}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
              >
                <Clock className="h-3.5 w-3.5" />
                Snooze
              </button>
            </div>
          </div>

          <div>
            <h2 className="text-sm font-semibold text-slate-900">Resolve</h2>
            <p className="mt-1 text-xs text-slate-500">
              Record how this discrepancy was verified and resolved (audit logged).
            </p>
            <div className="mt-2 flex flex-col gap-2">
              <input
                value={resolutionNote}
                onChange={(e) => setResolutionNote(e.target.value)}
                placeholder="Resolution note (min 3 chars)..."
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
              <button
                onClick={() => resolveMutation.mutate()}
                disabled={resolveMutation.isPending || resolutionNote.trim().length < 3}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Resolve Incident
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Safe Manual Recovery (OWNER / ADMIN only, strictly non-custodial) */}
      {isAdmin && data.status !== 'RESOLVED' && data.paymentId && (
        <section className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-6 shadow-sm">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-indigo-600" />
            <div className="flex-1">
              <h2 className="text-sm font-semibold text-slate-900">
                Safe Manual Recovery Notification
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                Before dispatching, StackPay independently re-verifies this payment live with Paystack, confirms workspace ownership, blocks duplicate fulfilment, signs the payload with HMAC-SHA256 + a stable event ID, and records an immutable audit entry. StackPay never moves funds or modifies your database directly.
              </p>
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                <select
                  value={selectedWebhookId}
                  onChange={(e) => setSelectedWebhookId(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">Select merchant webhook endpoint...</option>
                  {(webhooks ?? [])
                    .filter((w) => w.isActive)
                    .map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.description ? `${w.description} (${w.url})` : w.url}
                      </option>
                    ))}
                </select>
                <input
                  value={recoveryReason}
                  onChange={(e) => setRecoveryReason(e.target.value)}
                  placeholder="Reason for manual recovery (min 5 chars)..."
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                />
                <button
                  onClick={() => recoveryMutation.mutate()}
                  disabled={
                    recoveryMutation.isPending ||
                    !selectedWebhookId ||
                    recoveryReason.trim().length < 5
                  }
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  {recoveryMutation.isPending
                    ? 'Verifying with Paystack...'
                    : 'Verify & Dispatch Recovery Event'}
                </button>
              </div>
              {recoveryHistory && recoveryHistory.length > 0 && (
                <div className="mt-4 border-t border-indigo-100 pt-3">
                  <div className="text-xs font-semibold text-slate-700">
                    Recovery Attempt History
                  </div>
                  <ul className="mt-2 space-y-1.5 text-xs text-slate-600">
                    {recoveryHistory.map((r) => (
                      <li key={r.id} className="flex flex-wrap items-center gap-2">
                        <StatusBadge value={r.status} />
                        <span className="font-mono">{r.eventId}</span>
                        {r.httpStatusCode && <span>HTTP {r.httpStatusCode}</span>}
                        {r.rejectionReason && (
                          <span className="text-rose-600">{r.rejectionReason}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Evidence + Timeline */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-900">
            Supporting Evidence Snapshot
          </h2>
          <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-950 p-4 font-mono text-xs text-slate-100">
            {JSON.stringify(data.evidence, null, 2)}
          </pre>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-900">
            Payment Observation Timeline
          </h2>
          {!data.payment?.timelineEvents?.length ? (
            <p className="mt-3 text-sm text-slate-500">
              No timeline observations linked yet.
            </p>
          ) : (
            <ol className="mt-4 space-y-4 border-l-2 border-slate-200 pl-4">
              {data.payment.timelineEvents.map((evt) => (
                <li key={evt.id} className="relative">
                  <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-indigo-500 ring-4 ring-white" />
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge value={evt.source} />
                    <span className="font-mono text-[11px] text-slate-500">
                      {formatUtcTimestamp(evt.occurredAt)}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-slate-800">{evt.summary}</p>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}
