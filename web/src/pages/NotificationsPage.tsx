import React, { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Send } from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { formatUtcTimestamp } from '../lib/format';
import { StatusBadge } from '../components/StatusBadge';
import { ErrorBanner, LoadingState, SuccessBanner } from '../components/States';

interface NotificationPrefs {
  emailEnabled: boolean;
  recipientEmails: string[];
  effectiveRecipients: string[];
  minSeverity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  notifyOnIncidentOpened: boolean;
  notifyOnIncidentResolved: boolean;
}

interface DeliveryItem {
  id: string;
  eventType: string;
  recipient: string;
  subject: string;
  status: string;
  attempts: number;
  lastError: string | null;
  sentAt: string | null;
  createdAt: string;
}

export function NotificationsPage() {
  const { activeWorkspace } = useAuth();
  const queryClient = useQueryClient();
  const isAdmin =
    activeWorkspace?.role === 'OWNER' || activeWorkspace?.role === 'ADMIN';

  const [emailEnabled, setEmailEnabled] = useState(true);
  const [recipientsText, setRecipientsText] = useState('');
  const [minSeverity, setMinSeverity] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'>('MEDIUM');
  const [notifyOpened, setNotifyOpened] = useState(true);
  const [notifyResolved, setNotifyResolved] = useState(false);
  const [feedback, setFeedback] = useState<{ ok?: string; err?: string }>({});

  const { data: prefs, isLoading } = useQuery({
    queryKey: ['notification-prefs', activeWorkspace?.id],
    queryFn: () => apiRequest<NotificationPrefs>('/api/v1/notifications/preferences'),
    enabled: Boolean(activeWorkspace?.id),
  });

  const { data: deliveries } = useQuery({
    queryKey: ['notification-deliveries', activeWorkspace?.id],
    queryFn: () => apiRequest<DeliveryItem[]>('/api/v1/notifications/deliveries'),
    enabled: Boolean(activeWorkspace?.id),
  });

  useEffect(() => {
    if (prefs) {
      setEmailEnabled(prefs.emailEnabled);
      setRecipientsText(prefs.recipientEmails.join(', '));
      setMinSeverity(prefs.minSeverity);
      setNotifyOpened(prefs.notifyOnIncidentOpened);
      setNotifyResolved(prefs.notifyOnIncidentResolved);
    }
  }, [prefs]);

  const saveMutation = useMutation({
    mutationFn: () => {
      const recipientEmails = recipientsText
        .split(',')
        .map((e) => e.trim())
        .filter(Boolean);
      return apiRequest('/api/v1/notifications/preferences', {
        method: 'PUT',
        body: {
          emailEnabled,
          recipientEmails,
          minSeverity,
          notifyOnIncidentOpened: notifyOpened,
          notifyOnIncidentResolved: notifyResolved,
        },
      });
    },
    onSuccess: () => {
      setFeedback({ ok: 'Notification preferences saved.' });
      void queryClient.invalidateQueries({ queryKey: ['notification-prefs'] });
    },
    onError: (e) =>
      setFeedback({ err: e instanceof ApiError ? e.message : 'Save failed' }),
  });

  const testMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ message: string }>('/api/v1/notifications/test', {
        method: 'POST',
      }),
    onSuccess: (res) => {
      setFeedback({ ok: res.message });
      void queryClient.invalidateQueries({ queryKey: ['notification-deliveries'] });
    },
    onError: (e) =>
      setFeedback({ err: e instanceof ApiError ? e.message : 'Test alert failed' }),
  });

  if (isLoading) return <LoadingState label="Loading notification settings..." />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Incident Notifications
          </h1>
          <p className="text-sm text-slate-500">
            Configure deduplicated email alerts with automatic retry handling. Slack integration arrives in Phase 6.
          </p>
        </div>
        {isAdmin && (
          <button
            onClick={() => testMutation.mutate()}
            disabled={testMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Send className="h-3.5 w-3.5" />
            Send Test Alert
          </button>
        )}
      </div>

      {feedback.err && <ErrorBanner message={feedback.err} />}
      {feedback.ok && <SuccessBanner message={feedback.ok} />}

      <form
        onSubmit={(e: React.FormEvent) => {
          e.preventDefault();
          saveMutation.mutate();
        }}
        className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
      >
        <label className="flex items-center gap-2.5 text-sm font-medium text-slate-900">
          <input
            type="checkbox"
            checked={emailEnabled}
            onChange={(e) => setEmailEnabled(e.target.checked)}
            disabled={!isAdmin}
            className="h-4 w-4 rounded border-slate-300 text-indigo-600"
          />
          Enable email incident alerts
        </label>

        <div>
          <label className="block text-xs font-medium text-slate-700">
            Recipient emails (comma-separated; leave empty to alert workspace owners)
          </label>
          <input
            value={recipientsText}
            onChange={(e) => setRecipientsText(e.target.value)}
            disabled={!isAdmin}
            placeholder="finance@company.com, ops@company.com"
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          {prefs?.effectiveRecipients?.length ? (
            <p className="mt-1 text-xs text-slate-500">
              Active recipients: {prefs.effectiveRecipients.join(', ')}
            </p>
          ) : null}
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="block text-xs font-medium text-slate-700">
              Minimum severity
            </label>
            <select
              value={minSeverity}
              onChange={(e) => setMinSeverity(e.target.value as any)}
              disabled={!isAdmin}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="LOW">LOW and above</option>
              <option value="MEDIUM">MEDIUM and above</option>
              <option value="HIGH">HIGH and above</option>
              <option value="CRITICAL">CRITICAL only</option>
            </select>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={notifyOpened}
              onChange={(e) => setNotifyOpened(e.target.checked)}
              disabled={!isAdmin}
              className="h-4 w-4 rounded border-slate-300"
            />
            Notify when incident opens
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={notifyResolved}
              onChange={(e) => setNotifyResolved(e.target.checked)}
              disabled={!isAdmin}
              className="h-4 w-4 rounded border-slate-300"
            />
            Notify when resolved
          </label>
        </div>

        {isAdmin && (
          <button
            type="submit"
            disabled={saveMutation.isPending}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {saveMutation.isPending ? 'Saving...' : 'Save Preferences'}
          </button>
        )}
      </form>

      {/* Delivery Log */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">
            Recent Notification Deliveries
          </h2>
        </div>
        {!deliveries?.length ? (
          <div className="p-6 text-center text-sm text-slate-500">
            No notification deliveries yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-5 py-3">Subject & Recipient</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Attempts</th>
                  <th className="px-4 py-3">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {deliveries.map((d) => (
                  <tr key={d.id}>
                    <td className="px-5 py-3">
                      <div className="font-medium text-slate-900">{d.subject}</div>
                      <div className="text-xs text-slate-500">{d.recipient}</div>
                      {d.lastError && (
                        <div className="text-xs text-rose-600">{d.lastError}</div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge value={d.status} />
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {d.attempts}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {formatUtcTimestamp(d.sentAt ?? d.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
