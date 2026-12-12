import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Copy, KeyRound, Plus } from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { formatRelativeTime } from '../lib/format';
import { StatusBadge } from '../components/StatusBadge';
import { EmptyState, ErrorBanner, LoadingState, SuccessBanner } from '../components/States';

interface ApiKeyItem {
  id: string;
  name: string;
  keyPrefix: string | null;
  environment: 'TEST' | 'LIVE';
  scopes: string[];
  isActive: boolean;
  lastUsedAt: string | null;
  createdAt: string;
}

export function ApiKeysPage() {
  const { activeWorkspace } = useAuth();
  const queryClient = useQueryClient();
  const isAdmin =
    activeWorkspace?.role === 'OWNER' || activeWorkspace?.role === 'ADMIN';

  const [name, setName] = useState('');
  const [environment, setEnvironment] = useState<'TEST' | 'LIVE'>('TEST');
  const [newlyCreatedKey, setNewlyCreatedKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok?: string; err?: string }>({});

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['api-keys', activeWorkspace?.id],
    queryFn: () => apiRequest<ApiKeyItem[]>('/api/v1/keys'),
    enabled: Boolean(activeWorkspace?.id),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ key: { key: string; name: string } }>('/api/v1/keys', {
        method: 'POST',
        body: { name, environment },
      }),
    onSuccess: (res) => {
      setName('');
      setNewlyCreatedKey(res.key.key);
      setFeedback({ ok: `API key "${res.key.name}" created.` });
      void queryClient.invalidateQueries({ queryKey: ['api-keys'] });
    },
    onError: (e) =>
      setFeedback({ err: e instanceof ApiError ? e.message : 'Failed to create key' }),
  });

  const revokeMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/api/v1/keys/${id}/revoke`, { method: 'PATCH' }),
    onSuccess: () => {
      setFeedback({ ok: 'API key revoked.' });
      void queryClient.invalidateQueries({ queryKey: ['api-keys'] });
    },
  });

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback({});
    setNewlyCreatedKey(null);
    createMutation.mutate();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Workspace API Keys
        </h1>
        <p className="text-sm text-slate-500">
          Use these keys from your backend to report fulfilment outcomes (POST /api/v1/outcomes) and expected payments.
        </p>
      </div>

      {feedback.err && <ErrorBanner message={feedback.err} />}
      {feedback.ok && <SuccessBanner message={feedback.ok} />}

      {newlyCreatedKey && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4">
          <div className="text-xs font-semibold text-amber-900">
            Copy your new API key now — it will never be shown again:
          </div>
          <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-white px-3 py-2 font-mono text-xs text-slate-900">
            <span className="truncate">{newlyCreatedKey}</span>
            <button
              onClick={() => void navigator.clipboard.writeText(newlyCreatedKey)}
              className="inline-flex items-center gap-1 rounded bg-slate-900 px-2.5 py-1 text-white hover:bg-slate-700"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy
            </button>
          </div>
        </div>
      )}

      {isAdmin && (
        <form
          onSubmit={handleCreate}
          className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
        >
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Key label (e.g. Backend Fulfilment Service)"
            className="min-w-[240px] flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <select
            value={environment}
            onChange={(e) => setEnvironment(e.target.value as 'TEST' | 'LIVE')}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="TEST">TEST</option>
            <option value="LIVE">LIVE</option>
          </select>
          <button
            type="submit"
            disabled={createMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            Generate Key
          </button>
        </form>
      )}

      {isLoading ? (
        <LoadingState label="Loading API keys..." />
      ) : error ? (
        <ErrorBanner
          message={error instanceof Error ? error.message : 'Failed to load API keys'}
          onRetry={() => void refetch()}
        />
      ) : !data?.length ? (
        <EmptyState
          title="No API keys created yet"
          description="Generate a workspace-scoped API key to start reporting post-payment fulfilment outcomes from your server."
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-5 py-3">Name & Prefix</th>
                <th className="px-4 py-3">Env</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Last Used</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.map((k) => (
                <tr key={k.id}>
                  <td className="px-5 py-3.5">
                    <div className="flex items-center gap-2 font-medium text-slate-900">
                      <KeyRound className="h-4 w-4 text-slate-400" />
                      {k.name}
                    </div>
                    <div className="font-mono text-xs text-slate-500">
                      {k.keyPrefix ? `${k.keyPrefix}••••` : 'legacy key'}
                    </div>
                  </td>
                  <td className="px-4 py-3.5">
                    <StatusBadge value={k.environment} />
                  </td>
                  <td className="px-4 py-3.5">
                    <StatusBadge value={k.isActive ? 'ACTIVE' : 'DISABLED'} />
                  </td>
                  <td className="px-4 py-3.5 text-xs text-slate-500">
                    {formatRelativeTime(k.lastUsedAt)}
                  </td>
                  <td className="px-4 py-3.5 text-right">
                    {isAdmin && k.isActive && (
                      <button
                        onClick={() => revokeMutation.mutate(k.id)}
                        className="rounded-lg border border-rose-200 px-3 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50"
                      >
                        Revoke
                      </button>
                    )}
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
