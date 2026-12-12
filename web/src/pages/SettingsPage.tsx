import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiRequest, ApiError } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { formatUtcTimestamp } from '../lib/format';
import { ErrorBanner, LoadingState, SuccessBanner } from '../components/States';

interface AuditLogItem {
  id: string;
  action: string;
  resourceType: string | null;
  resourceId: string | null;
  metadata: Record<string, any> | null;
  createdAt: string;
}

export function SettingsPage() {
  const { activeWorkspace, refreshProfile } = useAuth();
  const queryClient = useQueryClient();
  const isAdmin =
    activeWorkspace?.role === 'OWNER' || activeWorkspace?.role === 'ADMIN';

  const [wsName, setWsName] = useState(activeWorkspace?.name ?? '');
  const [newWsName, setNewWsName] = useState('');
  const [feedback, setFeedback] = useState<{ ok?: string; err?: string }>({});

  const { data: auditLogs, isLoading } = useQuery({
    queryKey: ['audit-logs', activeWorkspace?.id],
    queryFn: () => apiRequest<AuditLogItem[]>('/api/v1/dashboard/audit-logs'),
    enabled: Boolean(activeWorkspace?.id),
  });

  const renameMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/api/v1/workspaces/${activeWorkspace?.id}`, {
        method: 'PATCH',
        body: { name: wsName },
      }),
    onSuccess: async () => {
      setFeedback({ ok: 'Workspace renamed.' });
      await refreshProfile();
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
    },
    onError: (e) =>
      setFeedback({ err: e instanceof ApiError ? e.message : 'Rename failed' }),
  });

  const createWsMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/workspaces', {
        method: 'POST',
        body: { name: newWsName },
      }),
    onSuccess: async () => {
      setNewWsName('');
      setFeedback({ ok: 'New workspace created. Switch to it in the sidebar.' });
      await refreshProfile();
    },
    onError: (e) =>
      setFeedback({ err: e instanceof ApiError ? e.message : 'Create failed' }),
  });

  const logoutAllMutation = useMutation({
    mutationFn: () => apiRequest('/api/v1/auth/logout-all', { method: 'POST' }),
    onSuccess: () => {
      setFeedback({ ok: 'All other active refresh sessions have been revoked.' });
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Workspace Settings & Audit Log
        </h1>
        <p className="text-sm text-slate-500">
          Manage workspace configuration, active sessions, and immutable security audit history.
        </p>
      </div>

      {feedback.err && <ErrorBanner message={feedback.err} />}
      {feedback.ok && <SuccessBanner message={feedback.ok} />}

      <div className="grid gap-6 lg:grid-cols-2">
        {isAdmin && (
          <form
            onSubmit={(e: React.FormEvent) => {
              e.preventDefault();
              renameMutation.mutate();
            }}
            className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <h2 className="text-sm font-semibold text-slate-900">
              Rename Active Workspace
            </h2>
            <div className="mt-3 flex gap-2">
              <input
                required
                minLength={2}
                value={wsName}
                onChange={(e) => setWsName(e.target.value)}
                className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={renameMutation.isPending}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                Save
              </button>
            </div>
          </form>
        )}

        <form
          onSubmit={(e: React.FormEvent) => {
            e.preventDefault();
            createWsMutation.mutate();
          }}
          className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
        >
          <h2 className="text-sm font-semibold text-slate-900">
            Create Another Workspace
          </h2>
          <div className="mt-3 flex gap-2">
            <input
              required
              minLength={2}
              value={newWsName}
              onChange={(e) => setNewWsName(e.target.value)}
              placeholder="e.g. Acme Staging"
              className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <button
              type="submit"
              disabled={createWsMutation.isPending}
              className="rounded-lg border border-slate-300 bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-700"
            >
              Create
            </button>
          </div>
        </form>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Session Security
          </h2>
          <p className="text-xs text-slate-500">
            Revoke all refresh tokens across other browsers and devices immediately.
          </p>
        </div>
        <button
          onClick={() => logoutAllMutation.mutate()}
          disabled={logoutAllMutation.isPending}
          className="rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
        >
          Revoke All Sessions
        </button>
      </div>

      {/* Audit Log */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">
            Workspace Audit History
          </h2>
        </div>
        {isLoading ? (
          <div className="p-5">
            <LoadingState label="Loading audit history..." />
          </div>
        ) : !auditLogs?.length ? (
          <div className="p-6 text-center text-sm text-slate-500">
            No audit events recorded for this workspace yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-5 py-3">Action</th>
                  <th className="px-4 py-3">Resource</th>
                  <th className="px-4 py-3">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-5 py-3 font-mono text-xs font-semibold text-slate-800">
                      {log.action}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-500">
                      {log.resourceType ? `${log.resourceType}:${log.resourceId ?? ''}` : '—'}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {formatUtcTimestamp(log.createdAt)}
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
