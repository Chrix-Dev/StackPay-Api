import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  LayoutDashboard,
  AlertTriangle,
  CreditCard,
  Plug,
  KeyRound,
  Users,
  Bell,
  BarChart3,
  Settings,
  LogOut,
  Menu,
  X,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';

const NAV_ITEMS = [
  { to: '/', label: 'Overview', icon: LayoutDashboard },
  { to: '/incidents', label: 'Incidents', icon: AlertTriangle, badge: true },
  { to: '/payments', label: 'Payments', icon: CreditCard },
  { to: '/connections', label: 'Connections', icon: Plug },
  { to: '/api-keys', label: 'API Keys', icon: KeyRound },
  { to: '/team', label: 'Team Members', icon: Users },
  { to: '/notifications', label: 'Notifications', icon: Bell },
  { to: '/usage', label: 'Usage & Billing', icon: BarChart3 },
  { to: '/settings', label: 'Settings & Audit', icon: Settings },
];

export function Layout({ children }: { children: React.ReactNode }) {
  const { user, activeWorkspace, selectWorkspace, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [mobileOpen, setMobileOpen] = useState(false);

  const { data: incidentSummary } = useQuery({
    queryKey: ['incidents-summary', activeWorkspace?.id],
    queryFn: () =>
      apiRequest<{ activeTotal: number }>('/api/v1/incidents/summary'),
    enabled: Boolean(activeWorkspace?.id),
    refetchInterval: 30000,
  });

  const handleWorkspaceChange = (workspaceId: string) => {
    selectWorkspace(workspaceId);
    void queryClient.invalidateQueries();
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const sidebarContent = (
    <div className="flex h-full flex-col bg-slate-900 text-slate-100">
      <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
        <Link to="/" className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight text-white">
              StackPay
            </div>
            <div className="text-[11px] text-slate-400">
              Payment Reliability
            </div>
          </div>
        </Link>
        <button
          onClick={() => setMobileOpen(false)}
          className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 lg:hidden"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Workspace switcher */}
      <div className="border-b border-slate-800 px-4 py-3">
        <label className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400">
          Workspace
        </label>
        <select
          value={activeWorkspace?.id ?? ''}
          onChange={(e) => handleWorkspaceChange(e.target.value)}
          className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-2 text-xs font-medium text-white focus:border-indigo-500 focus:outline-none"
        >
          {(user?.workspaces ?? []).map((ws) => (
            <option key={ws.id} value={ws.id}>
              {ws.name} ({ws.role})
            </option>
          ))}
        </select>
      </div>

      {/* Navigation */}
      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active =
            item.to === '/'
              ? location.pathname === '/'
              : location.pathname.startsWith(item.to);
          return (
            <Link
              key={item.to}
              to={item.to}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                active
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="h-4 w-4" />
                {item.label}
              </span>
              {item.badge && (incidentSummary?.activeTotal ?? 0) > 0 && (
                <span className="rounded-full bg-rose-500 px-2 py-0.5 text-[11px] font-semibold text-white">
                  {incidentSummary?.activeTotal}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      {/* User Footer */}
      <div className="border-t border-slate-800 p-4">
        <div className="mb-2 truncate text-xs font-medium text-slate-200">
          {user?.firstName} {user?.lastName}
        </div>
        <div className="mb-3 truncate text-[11px] text-slate-400">
          {user?.email}
        </div>
        <button
          onClick={() => void handleLogout()}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
        >
          <LogOut className="h-3.5 w-3.5" />
          Sign out
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-slate-50">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 lg:block">{sidebarContent}</aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="w-64 shrink-0">{sidebarContent}</div>
          <div
            className="flex-1 bg-slate-900/50"
            onClick={() => setMobileOpen(false)}
          />
        </div>
      )}

      {/* Main content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 lg:px-8">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMobileOpen(true)}
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div>
              <span className="text-sm font-semibold text-slate-900">
                {activeWorkspace?.name ?? 'StackPay'}
              </span>
              {activeWorkspace && (
                <span className="ml-2 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                  {activeWorkspace.plan} Plan
                </span>
              )}
            </div>
          </div>
          <div className="text-xs text-slate-500">
            Non-custodial payment monitoring
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
