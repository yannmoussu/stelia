import { useCallback, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { SessionSchema, type Session } from '@stelia/contracts';
import { AuthContext, useAuth } from './context';
import { ApiError, errorMessage, isAbortError, request, requestWithoutResponse } from '../services/http';

function LockedSession() {
  const { session, login } = useAuth();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !session) return;
    const value = new FormData(event.currentTarget).get('password');
    event.currentTarget.reset();
    if (typeof value !== 'string' || !value) return;
    setBusy(true);
    try { await login(session.user.username, value); }
    catch (cause) { setMessage(errorMessage(cause)); }
    finally { setBusy(false); }
  }
  return <main className="min-h-screen grid place-items-center px-5">
    <form className="bg-white shadow-sm rounded-2xl max-w-md p-7 space-y-4" onSubmit={(event) => void unlock(event)}>
      <h1 className="text-xl font-semibold">Espace verrouillé</h1>
      <p className="text-sm text-slate-600">La session de cet onglet a changé. Votre travail reste ouvert. Utilisez le mot de passe du compte initial pour le retrouver.</p>
      <label className="block text-sm font-medium">Mot de passe
        <input type="password" autoComplete="current-password" name="password" required disabled={busy} className="block w-full border rounded-lg mt-2 p-3" />
      </label>
      {message && <p role="alert" className="text-red-700 text-sm">{message}</p>}
      <button type="submit" className="bg-brand-blue rounded-lg py-3 px-5 font-semibold text-white" disabled={busy}>{busy ? 'Vérification…' : 'Reprendre mon travail'}</button>
      <a href="/app" target="_blank" rel="noopener noreferrer" className="block text-brand-blue text-sm">Ouvrir la session actuelle dans un autre onglet</a>
    </form>
  </main>;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const mounted = useRef(false);
  const channel = useRef<BroadcastChannel | null>(null);
  const check = useRef<AbortController | null>(null);

  useLayoutEffect(() => {
    mounted.current = true;
    if (typeof BroadcastChannel !== 'undefined') channel.current = new BroadcastChannel('stelia-auth');
    return () => {
      mounted.current = false;
      channel.current?.close();
      channel.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    const events = channel.current;
    const controller = new AbortController();
    // Discard a session response requested before the shared cookie changed.
    const invalidate = () => {
      controller.abort();
      setAttempt(n => n + 1);
    };
    events?.addEventListener('message', invalidate);
    request('/auth/session', SessionSchema, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setSession(result); })
      .catch((cause: unknown) => {
        if (controller.signal.aborted || isAbortError(cause)) return;
        if (cause instanceof ApiError && cause.status === 401) setSession(null);
        else setError(errorMessage(cause));
      })
      .finally(() => {
        events?.removeEventListener('message', invalidate);
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
      events?.removeEventListener('message', invalidate);
    };
  }, [attempt]);

  // A cookie is shared between tabs. Never replace a mounted form's identity
  // with the account returned by another tab's session refresh.
  useLayoutEffect(() => {
    if (!session) return;
    const events = channel.current;
    const verify = async () => {
      check.current?.abort();
      const controller = new AbortController();
      check.current = controller;
      try {
        const current = await request('/auth/session', SessionSchema, { signal: controller.signal });
        if (!controller.signal.aborted) setLocked(current.user.id !== session.user.id);
      } catch (cause) {
        if (controller.signal.aborted) return;
        if (cause instanceof ApiError && cause.status === 401) setLocked(true);
      }
    };
    const changed = () => { setLocked(true); void verify(); };
    const onVisible = () => { if (!document.hidden) void verify(); };
    const onRestore = (event: PageTransitionEvent) => { if (event.persisted) changed(); };
    events?.addEventListener('message', changed);
    window.addEventListener('focus', verify);
    window.addEventListener('pageshow', onRestore);
    window.addEventListener('stelia:account-changed', changed);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      check.current?.abort();
      events?.removeEventListener('message', changed);
      window.removeEventListener('focus', verify);
      window.removeEventListener('pageshow', onRestore);
      window.removeEventListener('stelia:account-changed', changed);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [session]);

  const login = useCallback(async (username: string, password: string) => {
    const result = await request('/auth/login', SessionSchema, { method: 'POST', body: JSON.stringify({ username, password }) });
    if (!mounted.current) return;
    check.current?.abort();
    channel.current?.postMessage('changed');
    if (session && session.user.id !== result.user.id) {
      setLocked(true);
      throw new Error('Ce compte ne correspond plus à la session initiale.');
    }
    setSession(result);
    setLocked(false);
    setError(null);
  }, [session]);
  const logout = useCallback(async () => {
    await requestWithoutResponse('/auth/logout', {
      method: 'POST', headers: session ? { 'X-Stelia-User': session.user.id } : undefined,
    });
    if (mounted.current) {
      check.current?.abort();
      channel.current?.postMessage('changed');
      setSession(null);
      setLocked(false);
    }
  }, [session]);

  return <AuthContext.Provider value={{ session, loading, locked, error, retry: () => { setLoading(true); setError(null); setAttempt((value) => value + 1); }, login, logout }}>
    <div className="session-content" hidden={locked} inert={locked} style={locked ? { display: 'none' } : undefined}>{children}</div>
    {locked && <LockedSession />}
  </AuthContext.Provider>;
}
