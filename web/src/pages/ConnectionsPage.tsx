import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Copy, HeartPulse, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { formatRelativeTime } from '../lib/format';
import { StatusBadge } from '../components/StatusBadge';
import { EmptyState, ErrorBanner, LoadingState, SuccessBanner } from '../components/States';

interface ConnectionItem {
  id: string;
  label: string;
  provider: string;
  environment: 'TEST' | 'LIVE';
  status: string;
  secretLast4: string;
  webhookIngestUrl: string;
  lastSyncedAt: string | null;
  lastErrorMessage: string | null;
  healthCheckedAt: string | null;
}

export function ConnectionsPage() {
  const { activeWorkspace } = useAuth();
  const queryClient = useQueryClient();
  const isAdmin =
    activeWorkspace?.role === 'OWNER' || activeWorkspace?.role === 'ADMIN';

  const [label, setLabel] = useState('');
  const [environment, setEnvironment] = useState<'TEST' | 'LIVE'>('TEST');
  const [secretKey, setSecretKey] = useState('');
  const [feedback, setFeedback] = useState<{ ok?: string; err?: string }>({});

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['connections', activeWorkspace?.id],
    queryFn: () => apiRequest<ConnectionItem[]>('/api/v1/connections'),
    enabled: Boolean(activeWorkspace?.id),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiRequest<ConnectionItem>('/api/v1/connections', {
        method: 'POST',
        body: { label, environment, secretKey, provider: 'PAYSTACK' },
      }),
    onSuccess: (created) => {
      setLabel('');
      setSecretKey('');
      setFeedback({
        ok: `Paystack ${created.environment} connection "${created.label}" verified and encrypted.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['connections'] });
    },
    onError: (e) =>
      setFeedback({ err: e instanceof ApiError ? e.message : 'Failed to connect' }),
  });

  const healthMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest<ConnectionItem>(`/api/v1/connections/${id}/health-check`, {
        method: 'POST',
      }),
    onSuccess: (c) => {
      setFeedback({ ok: `Health check for "${c.label}": ${c.status}` });
      void queryClient.invalidateQueries({ queryKey: ['connections'] });
    },
    onError: (e) =>
      setFeedback({ err: e instanceof ApiError ? e.message : 'Health check failed' }),
  });

  const syncMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/api/v1/connections/${id}/sync`, { method: 'POST' }),
    onSuccess: () => {
      setFeedback({ ok: 'Sync poll job queued for background worker.' });
    },
    onError: (e) =>
      setFeedback({ err: e instanceof ApiError ? e.message : 'Sync failed' }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/api/v1/connections/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setFeedback({ ok: 'Provider connection deleted.' });
      void queryClient.invalidateQueries({ queryKey: ['connections'] });
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback({});
    createMutation.mutate();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Paystack Connections & Health
        </h1>
        <p className="text-sm text-slate-500">
          Connect your workspace's own Paystack test or live credentials. Keys are AES-256-GCM encrypted and never returned after saving.
        </p>
      </div>

      {feedback.err && <ErrorBanner message={feedback.err} />}
      {feedback.ok && <SuccessBanner message={feedback.ok} />}

      {isAdmin && (
        <form
          onSubmit={handleSubmit}
          className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
        >
          <h2 className="text-sm font-semibold text-slate-900">
            Add Paystack Connection
          </h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <input
              required
              minLength={2}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Label (e.g. Paystack Live Checkout)"
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <select
              value={environment}
              onChange={(e) => setEnvironment(e.target.value as 'TEST' | 'LIVE')}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="TEST">TEST (sk_test_...)</option>
              <option value="LIVE">LIVE (sk_live_...)</option>
            </select>
            <input
              required
              type="password"
              value={secretKey}
              onChange={(e) => setSecretKey(e.target.value)}
              placeholder={environment === 'TEST' ? 'sk_test_...' : 'sk_live_...'}
              className="rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
            />
          </div>
          <div className="mt-4 flex items-center justify-between gap-3">
            <p className="text-xs text-slate-500">
              StackPay performs read-only verification before saving and never initiates transfers or refunds.
            </p>
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              {createMutation.isPending ? 'Verifying...' : 'Connect Paystack'}
            </button>
          </div>
        </form>
      )}

      {isLoading ? (
        <LoadingState label="Loading provider connections..." />
      ) : error ? (
        <ErrorBanner
          message={error instanceof Error ? error.message : 'Failed to load connections'}
          onRetry={() => void refetch()}
        />
      ) : !data?.length ? (
        <EmptyState
          title="No Paystack accounts connected"
          description="Add a Paystack test or live secret key above to start monitoring settlements and syncing payment history."
        />
      ) : (
        <div className="space-y-4">
          {data.map((conn) => (
            <div
              key={conn.id}
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-semibold text-slate-900">
                      {conn.label}
                    </h3>
                    <StatusBadge value={conn.environment} />
                    <StatusBadge value={conn.status} />
                  </div>
                  <p className="mt-1 font-mono text-xs text-slate-500">
                    Key ending in ••••{conn.secretLast4} · Last sync:{' '}
                    {formatRelativeTime(conn.lastSyncedAt)}
                  </p>
                  {conn.lastErrorMessage && (
                    <p className="mt-1 text-xs text-rose-600">
                      Last error: {conn.lastErrorMessage}
                    </p>
                  )}
                </div>

                {isAdmin && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => healthMutation.mutate(conn.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <HeartPulse className="h-3.5 w-3.5" />
                      Check Health
                    </button>
                    <button
                      onClick={() => syncMutation.mutate(conn.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Sync Now
                    </button>
                    <button
                      onClick={() => deleteMutation.mutate(conn.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>

              <div className="mt-4 flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs">
                <div className="truncate font-mono text-slate-600">
                  <span className="font-sans font-medium text-slate-500">
                    Optional secondary webhook URL:{' '}
                  </span>
                  {conn.webhookIngestUrl}
                </div>
                <button
                  onClick={() => {
                    void navigator.clipboard.writeText(conn.webhookIngestUrl);
                    setFeedback({ ok: 'Webhook ingest URL copied to clipboard.' });
                  }}
                  className="shrink-0 rounded p-1 text-slate-500 hover:bg-slate-200"
                  title="Copy URL"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
