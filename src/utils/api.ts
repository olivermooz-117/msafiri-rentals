// Shared API request helper used by every frontend mutation and query.
// All requests send credentials (cookies) and, once the session has loaded,
// the current CSRF token so state-changing requests pass server-side CSRF
// protection. Call setCsrfToken() after the session CSRF token is obtained.

let csrfToken: string | null = null;

export function setCsrfToken(token: string | null) {
  csrfToken = token;
}

export function getCsrfToken(): string | null {
  return csrfToken;
}

export async function apiRequest(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(init.headers as HeadersInit);
  headers.set('Content-Type', 'application/json');
  if (csrfToken) headers.set('X-CSRF-Token', csrfToken);
  return fetch(input, {
    ...init,
    headers,
    credentials: 'include',
  });
}

export async function apiJson<T = unknown>(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<T> {
  const res = await apiRequest(input, init);
  let data: T | { error?: string } = {};
  if (res.status !== 204) {
    try {
      data = (await res.json()) as T;
    } catch {
      // non-JSON response
    }
  }
  if (!res.ok) {
    const err = (data as { error?: string }).error ?? `Request failed (${res.status}).`;
    throw new Error(String(err));
  }
  return data as T;
}
