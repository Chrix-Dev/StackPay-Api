import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { StatusBadge } from '../components/StatusBadge';
import { ErrorBanner, LoadingState, SuccessBanner } from '../components/States';

interface MemberItem {
  id: string;
  role: 'OWNER' | 'ADMIN' | 'MEMBER';
  joinedAt: string;
  user: {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
  };
}

export function TeamPage() {
  const { activeWorkspace } = useAuth();
  const queryClient = useQueryClient();
  const isAdmin =
    activeWorkspace?.role === 'OWNER' || activeWorkspace?.role === 'ADMIN';

  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'MEMBER' | 'ADMIN' | 'OWNER'>('MEMBER');
  const [feedback, setFeedback] = useState<{ ok?: string; err?: string }>({});

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['workspace-members', activeWorkspace?.id],
    queryFn: () =>
      apiRequest<MemberItem[]>(
        `/api/v1/workspaces/${activeWorkspace?.id}/members`,
      ),
    enabled: Boolean(activeWorkspace?.id),
  });

  const addMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/api/v1/workspaces/${activeWorkspace?.id}/members`, {
        method: 'POST',
        body: { email, role },
      }),
    onSuccess: () => {
      setEmail('');
      setFeedback({ ok: 'Team member added to workspace.' });
      void queryClient.invalidateQueries({ queryKey: ['workspace-members'] });
    },
    onError: (e) =>
      setFeedback({ err: e instanceof ApiError ? e.message : 'Unable to add member' }),
  });

  const removeMutation = useMutation({
    mutationFn: (memberId: string) =>
      apiRequest(
        `/api/v1/workspaces/${activeWorkspace?.id}/members/${memberId}`,
        { method: 'DELETE' },
      ),
    onSuccess: () => {
      setFeedback({ ok: 'Member removed.' });
      void queryClient.invalidateQueries({ queryKey: ['workspace-members'] });
    },
    onError: (e) =>
      setFeedback({ err: e instanceof ApiError ? e.message : 'Unable to remove member' }),
  });

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback({});
    addMutation.mutate();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Team Members
        </h1>
        <p className="text-sm text-slate-500">
          Manage who can investigate incidents, connect providers, and rotate keys in this workspace.
        </p>
      </div>

      {feedback.err && <ErrorBanner message={feedback.err} />}
      {feedback.ok && <SuccessBanner message={feedback.ok} />}

      {isAdmin && (
        <form
          onSubmit={handleAdd}
          className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
        >
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Registered user email (ops@company.com)"
            className="min-w-[240px] flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <select
            value={role}
            onChange={(e) =>
              setRole(e.target.value as 'MEMBER' | 'ADMIN' | 'OWNER')
            }
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="MEMBER">MEMBER</option>
            {activeWorkspace?.role === 'OWNER' && (
              <>
                <option value="ADMIN">ADMIN</option>
                <option value="OWNER">OWNER</option>
              </>
            )}
          </select>
          <button
            type="submit"
            disabled={addMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <UserPlus className="h-4 w-4" />
            Add Member
          </button>
        </form>
      )}

      {isLoading ? (
        <LoadingState label="Loading team members..." />
      ) : error ? (
        <ErrorBanner
          message={error instanceof Error ? error.message : 'Failed to load members'}
          onRetry={() => void refetch()}
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-5 py-3">Member</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(data ?? []).map((m) => (
                <tr key={m.id}>
                  <td className="px-5 py-3.5">
                    <div className="font-medium text-slate-900">
                      {m.user.firstName} {m.user.lastName}
                    </div>
                    <div className="text-xs text-slate-500">{m.user.email}</div>
                  </td>
                  <td className="px-4 py-3.5">
                    <StatusBadge value={m.role} />
                  </td>
                  <td className="px-4 py-3.5 text-right">
                    {isAdmin && (
                      <button
                        onClick={() => removeMutation.mutate(m.id)}
                        className="rounded-lg border border-rose-200 px-3 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50"
                      >
                        Remove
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
