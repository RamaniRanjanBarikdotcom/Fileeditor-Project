import { ErrorCode, type ApiResponse } from '@docconv/shared-types';
import { accessError } from './access-state';

const ACCESS_TOKEN_KEY = 'atk';
/** First-paint hint of the signed-in user's Blog Studio theme (cleared on sign-out). */
export const BLOG_STUDIO_THEME_CACHE_KEY = 'apptoolkitlab-blog-studio-theme';

let inMemoryAccessToken: string | null = null;
let restorePromise: Promise<string | null> | null = null;
let sessionChange = 0;
const sessionListeners = new Set<() => void>();
const versionListeners = new Set<(version: string | null) => void>();

export function subscribeAuthSession(listener: () => void): () => void {
  sessionListeners.add(listener);
  return () => { sessionListeners.delete(listener); };
}

export function subscribeAccessVersion(listener: (version: string | null) => void): () => void {
  versionListeners.add(listener);
  return () => { versionListeners.delete(listener); };
}

function observeAccess(response: Response, url: string, requestedToken: string | null) {
  if (requestedToken && requestedToken === getAccessToken() && !url.endsWith('/me/access')) {
    const version = response.headers.get('X-Access-Version');
    versionListeners.forEach((listener) => listener(version));
  }
}

export function isImpersonationToken(token: string | null): boolean {
  if (!token) return false;
  try {
    const raw = token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/');
    return Object.hasOwn(JSON.parse(atob(raw)), 'imp');
  } catch {
    return false;
  }
}

export function setAccessToken(token: string | null) {
  const changed = inMemoryAccessToken !== token;
  inMemoryAccessToken = token;
  sessionChange += 1;
  // Persist to sessionStorage so the token survives page refreshes and new
  // tabs opened from the same origin (sessionStorage is tab-specific but
  // we copy it via the storage event — see below).
  try {
    if (token) {
      sessionStorage.setItem(ACCESS_TOKEN_KEY, token);
    } else {
      sessionStorage.removeItem(ACCESS_TOKEN_KEY);
      // The next person on this browser must not inherit this user's theme.
      localStorage.removeItem(BLOG_STUDIO_THEME_CACHE_KEY);
    }
  } catch {
    // sessionStorage may be unavailable in some private-browsing modes.
  }
  if (changed) sessionListeners.forEach((listener) => listener());
}

export function getAccessToken(): string | null {
  if (inMemoryAccessToken) return inMemoryAccessToken;
  // Hydrate from sessionStorage on the first call within a page.
  try {
    const stored = sessionStorage.getItem(ACCESS_TOKEN_KEY);
    if (stored) {
      inMemoryAccessToken = stored;
      return stored;
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * Attempts to restore the access token, in order:
 *   1. In-memory value (already set this render)
 *   2. sessionStorage  (survives page refresh in the same tab)
 *   3. /auth/refresh   (uses the HttpOnly refresh cookie — 30-day lifetime)
 *
 * Multiple parallel callers share the same in-flight promise so we only
 * hit the refresh endpoint once per page load.
 */
export function restoreAccessToken(): Promise<string | null> {
  const cached = getAccessToken();
  if (cached) return Promise.resolve(cached);
  return restoreAccessTokenAfterUnauthorized();
}

function restoreAccessTokenAfterUnauthorized(): Promise<string | null> {
  if (restorePromise) return restorePromise;
  const initialSession = sessionChange;

  restorePromise = fetch('/api/v1/auth/refresh', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'AppToolkitLabApp',
    },
    credentials: 'include',
  })
    .then(async (response) => {
      if (!response.ok) return null;
      const payload = await response.json();
      const token: string | null = payload.data?.accessToken || null;
      if (initialSession !== sessionChange) return null;
      if (token) setAccessToken(token);
      return token;
    })
    .catch(() => null)
    .finally(() => {
      restorePromise = null;
    });

  return restorePromise;
}

export async function fetchApi<T = any>(
  endpoint: string,
  options: RequestInit = {},
): Promise<ApiResponse<T>> {
  const url = endpoint.startsWith('/') ? `/api/v1${endpoint}` : `/api/v1/${endpoint}`;
  const headers = new Headers(options.headers || {});

  headers.set('X-Requested-With', 'AppToolkitLabApp');

  if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  // Hydrate from sessionStorage before every call in case a new page just loaded.
  if (!inMemoryAccessToken) getAccessToken();

  if (inMemoryAccessToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryAccessToken}`);
  }

  // Include credentials for HttpOnly refresh cookies
  const fetchOptions: RequestInit = {
    ...options,
    headers,
    credentials: 'include',
  };

  let response: Response;
  try {
    response = await fetch(url, fetchOptions);
  } catch {
    return {
      success: false,
      error: {
        code: ErrorCode.NETWORK_ERROR,
        message: 'The server is unavailable. Check your connection and try again.',
      },
    };
  }

  // If 401 Unauthorized, try to silently refresh and retry once.
  const isAnonymousEndpoint =
    (!inMemoryAccessToken && endpoint.includes('/tools/')) ||
    endpoint.includes('/capabilities') ||
    endpoint.includes('/health') ||
    endpoint.includes('/auth/login') ||
    endpoint.includes('/auth/register') ||
    endpoint.includes('/auth/refresh') ||
    endpoint.includes('/auth/forgot-password') ||
    endpoint.includes('/auth/reset-password');

  const requestedToken = headers.get('Authorization')?.replace(/^Bearer /i, '') ?? null;
  if (response.status === 401 && !isAnonymousEndpoint && !isImpersonationToken(requestedToken) &&
      (!requestedToken || requestedToken === getAccessToken())) {
    const initialSession = sessionChange;
    try {
      const token = await restoreAccessTokenAfterUnauthorized();
      if (token && token === getAccessToken()) {
        headers.set('Authorization', `Bearer ${token}`);
        response = await fetch(url, { ...fetchOptions, headers });
      } else if (initialSession === sessionChange) {
        setAccessToken(null);
      }
    } catch {
      if (initialSession === sessionChange) setAccessToken(null);
    }
  }
  observeAccess(response, url, headers.get('Authorization')?.replace(/^Bearer /i, '') ?? null);

  try {
    const data = await response.json();
    if (response.ok) return data;
    const error = accessError(typeof data?.error === 'object' && data.error ? data.error : data ?? {});
    return { success: false, error: { ...error, code: error.code as ErrorCode } };
  } catch {
    const message =
      response.status >= 500
        ? 'The service is temporarily unavailable. Please try again shortly.'
        : `The request failed (${response.status}). Please try again.`;
    return {
      success: response.ok,
      error: response.ok
        ? undefined
        : {
            code: ErrorCode.INTERNAL_ERROR,
            message,
          },
    };
  }
}

export async function fetchWithAuth(url: string, options: RequestInit = {}): Promise<Response> {
  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'AppToolkitLabApp');

  if (!inMemoryAccessToken) getAccessToken(); // hydrate from sessionStorage

  if (inMemoryAccessToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryAccessToken}`);
  }

  const response = await fetch(url, { ...options, headers, credentials: 'include' });
  observeAccess(response, url, headers.get('Authorization')?.replace(/^Bearer /i, '') ?? null);
  return response;
}
