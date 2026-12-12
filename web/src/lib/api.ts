export const API_BASE =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') ??
  '';

export class ApiError extends Error {
  status: number;
  details: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

const ACCESS_KEY = 'stackpay_access_token';
const REFRESH_KEY = 'stackpay_refresh_token';
const WORKSPACE_KEY = 'stackpay_workspace_id';

export const tokenStore = {
  getAccess: () => sessionStorage.getItem(ACCESS_KEY),
  getRefresh: () => sessionStorage.getItem(REFRESH_KEY),
  getWorkspaceId: () => localStorage.getItem(WORKSPACE_KEY),
  setTokens: (access: string, refresh: string) => {
    sessionStorage.setItem(ACCESS_KEY, access);
    sessionStorage.setItem(REFRESH_KEY, refresh);
  },
  setWorkspaceId: (workspaceId: string) => {
    localStorage.setItem(WORKSPACE_KEY, workspaceId);
  },
  clear: () => {
    sessionStorage.removeItem(ACCESS_KEY);
    sessionStorage.removeItem(REFRESH_KEY);
    localStorage.removeItem(WORKSPACE_KEY);
  },
};

let refreshPromise: Promise<string | null> | null = null;

async function attemptTokenRefresh(): Promise<string | null> {
  const refreshToken = tokenStore.getRefresh();
  if (!refreshToken) return null;

  if (!refreshPromise) {
    refreshPromise = fetch(`${API_BASE}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    })
      .then(async (res) => {
        if (!res.ok) {
          tokenStore.clear();
          return null;
        }
        const data = (await res.json()) as {
          accessToken: string;
          refreshToken: string;
        };
        tokenStore.setTokens(data.accessToken, data.refreshToken);
        return data.accessToken;
      })
      .catch(() => {
        tokenStore.clear();
        return null;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }

  return refreshPromise;
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    auth?: boolean;
    workspaceId?: string | null;
  } = {},
): Promise<T> {
  const { method = 'GET', body, auth = true } = options;

  const buildHeaders = (accessToken: string | null) => {
    const headers: Record<string, string> = {};
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (auth && accessToken) {
      headers.Authorization = `Bearer ${accessToken}`;
    }
    const wsId =
      options.workspaceId !== undefined
        ? options.workspaceId
        : tokenStore.getWorkspaceId();
    if (auth && wsId) {
      headers['x-workspace-id'] = wsId;
    }
    return headers;
  };

  let res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: buildHeaders(tokenStore.getAccess()),
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (res.status === 401 && auth && tokenStore.getRefresh()) {
    const newAccess = await attemptTokenRefresh();
    if (newAccess) {
      res = await fetch(`${API_BASE}${path}`, {
        method,
        headers: buildHeaders(newAccess),
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    }
  }

  const text = await res.text();
  let parsed: any = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }

  if (!res.ok) {
    const rawMsg = parsed?.message;
    const msg = Array.isArray(rawMsg)
      ? rawMsg.join(', ')
      : typeof rawMsg === 'string'
        ? rawMsg
        : `Request failed (${res.status})`;
    throw new ApiError(res.status, msg, parsed);
  }

  return parsed as T;
}
