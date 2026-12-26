import { DirectApiError, directRequest, shouldUseDirectSupabase } from './directSupabaseApi.ts';

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

const CACHE_TTL_MS = 5 * 60_000;
const getCache = new Map<string, { data: unknown; ts: number }>();

export function invalidateApiCache(prefix?: string): void {
  if (!prefix) {
    getCache.clear();
    return;
  }
  for (const key of getCache.keys()) {
    if (key.startsWith(prefix)) getCache.delete(key);
  }
}

export function peekApiCache<T>(path: string): T | null {
  const entry = getCache.get(path);
  if (!entry) return null;
  if (Date.now() - entry.ts > CACHE_TTL_MS) {
    getCache.delete(path);
    return null;
  }
  return entry.data as T;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method || 'GET').toUpperCase();

  if (shouldUseDirectSupabase()) {
    try {
      const parsedBody =
        typeof init.body === 'string' && init.body.length > 0 ? JSON.parse(init.body) : undefined;
      const data = await directRequest<T>(method, path, parsedBody);
      if (method === 'GET') {
        getCache.set(path, { data, ts: Date.now() });
      } else {
        invalidateApiCache();
      }
      return data;
    } catch (err) {
      if (err instanceof DirectApiError) {
        if (err.status === 401 && !path.startsWith('/api/auth/')) {
          window.dispatchEvent(
            new CustomEvent('kb:session-expired', { detail: { code: err.code } })
          );
        }
        throw new ApiError(err.message, err.status, err.code);
      }
      throw err;
    }
  }

  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body && typeof init.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'fetch');

  const res = await fetch(path, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (res.headers.get('content-type')?.includes('text/plain')) {
    const text = await res.text();
    if (!res.ok) throw new ApiError(text || res.statusText, res.status);
    if (method === 'GET') getCache.set(path, { data: text, ts: Date.now() });
    return text as unknown as T;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/api/auth/')) {
      window.dispatchEvent(
        new CustomEvent('kb:session-expired', { detail: { code: data?.code } })
      );
    }
    throw new ApiError(data?.error || `Request failed (${res.status})`, res.status, data?.code);
  }

  if (method === 'GET') {
    getCache.set(path, { data, ts: Date.now() });
  } else {
    // Any mutation invalidates cached GET responses so balances, stock & dashboards stay fresh
    invalidateApiCache();
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  peek: <T>(path: string) => peekApiCache<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'POST', body: body !== undefined ? JSON.stringify(body) : undefined }),
  put: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PUT', body: body !== undefined ? JSON.stringify(body) : undefined }),
  del: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
};
