import { useEffectEvent, useLayoutEffect, useState } from 'react';
import { ApiError } from '../services/http';

// One request at a time, only while visible. An obsolete page must never
// apply a late response to the next user, consultation or editing session.
export function useLiveRefresh(
  enabled: boolean, interval: number,
  refresh: (signal: AbortSignal) => Promise<void>,
  onExpired: () => void,
) {
  const [unavailable, setUnavailable] = useState(false);
  const check = useEffectEvent(refresh);
  const expired = useEffectEvent(onExpired);
  useLayoutEffect(() => {
    if (!enabled) return;
    let timer: number | undefined;
    let active: AbortController | undefined;
    let delay = interval;
    const stop = () => {
      clearTimeout(timer);
      active?.abort();
      active = undefined;
    };
    const run = async () => {
      clearTimeout(timer);
      if (active || document.hidden) return;
      const request = new AbortController();
      active = request;
      try {
        await check(request.signal);
        if (request.signal.aborted) return;
        delay = interval;
        setUnavailable(false);
      } catch (e) {
        if (request.signal.aborted) return;
        if (e instanceof ApiError && e.status === 401) {
          expired();
          return;
        }
        setUnavailable(true);
        delay = Math.min(20_000, delay * 2);
      } finally {
        if (active === request) {
          active = undefined;
          timer = window.setTimeout(run, delay);
        }
      }
    };
    const visibility = () => { if (document.hidden) stop(); else void run(); };
    const offline = () => { stop(); setUnavailable(true); };
    window.addEventListener('focus', run);
    window.addEventListener('online', run);
    window.addEventListener('offline', offline);
    document.addEventListener('visibilitychange', visibility);
    timer = window.setTimeout(run, interval);
    return () => {
      stop();
      window.removeEventListener('focus', run);
      window.removeEventListener('online', run);
      window.removeEventListener('offline', offline);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [enabled, interval]);
  return unavailable;
}
