import { fetchApi, getAccessToken, setAccessToken } from './api';
import { validImpersonationExit, type ImpersonationRecord } from './platform-console';

const SESSION_KEY = 'app-impersonation';
interface ParentSession {
  token: string;
  sessionId: string;
  expiresAt: string;
}
let local: ParentSession | null = null;

export function impersonationSession(): ParentSession | null {
  if (local) return local;
  try {
    const data = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null');
    if (typeof data?.token === 'string' && typeof data.sessionId === 'string' && typeof data.expiresAt === 'string') local = data;
  } catch {
    return null;
  }
  return local;
}

export function startImpersonating({ accessToken, session }: { accessToken: string; session: ImpersonationRecord }) {
  const token = getAccessToken();
  if (!token || impersonationSession()) return false;
  local = { token, sessionId: session.id, expiresAt: session.expiresAt };
  try { sessionStorage.setItem(SESSION_KEY, JSON.stringify(local)); } catch { /* in-memory session remains available */ }
  setAccessToken(accessToken);
  return true;
}

export async function stopImpersonating(sessionId: string) {
  const response = await fetchApi(`/platform/impersonations/${encodeURIComponent(sessionId)}/end`, { method: 'POST', body: '{}' });
  if (!validImpersonationExit(response)) return response.error?.message ?? 'Could not end impersonation.';
  const original = impersonationSession();
  local = null;
  try { sessionStorage.removeItem(SESSION_KEY); } catch { /* the in-memory session has already been cleared */ }
  setAccessToken(original?.token ?? null);
  return null;
}
