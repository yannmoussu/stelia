import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../auth/context';
import { CapabilityContext, useCapabilities } from '../features/capabilities';
import { ApiError } from '../services/http';
import { BillingContext, readBilling, type Billing } from './billing';

interface Check {
  owner: string;
  route: string;
  attempt: number;
  bill: Billing | null;
  pending: boolean;
}

export function BillingProvider({ children }: { children: ReactNode }) {
  const { session, locked } = useAuth();
  const userId = session!.user.id;
  const services = useCapabilities();
  const location = useLocation();
  const [attempt, setAttempt] = useState(0);
  const refresh = useCallback(() => setAttempt(count => count + 1), []);
  const [check, setCheck] = useState<Check | null>(null);

  useEffect(() => {
    if (locked) return;
    const controller = new AbortController();
    const { signal } = controller;
    const account = location.pathname === '/account';
    const returned = account && new URLSearchParams(location.search).get('checkout') === 'success';
    let timer: number | undefined;
    // A redirect never grants access. Give the signed webhook a short time to reach the API.
    const load = async (retries: number) => {
      const current = { owner: userId, route: location.key, attempt };
      try {
        const bill = await readBilling(userId, signal);
        if (signal.aborted) return;
        const pending = returned && bill.mode === 'stripe' && bill.status !== 'active' && retries > 0;
        setCheck({ ...current, bill, pending });
        if (pending) timer = window.setTimeout(() => void load(retries - 1), 2_500);
      } catch (cause) {
        if (signal.aborted) return;
        setCheck({ ...current, bill: null, pending: false });
        if (cause instanceof ApiError && cause.status === 401) window.dispatchEvent(new Event('stelia:account-changed'));
      }
    };
    void load(4);
    // Avoid interrupting a voice recording when the user returns to a consultation.
    if (account) window.addEventListener('focus', refresh);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      if (account) window.removeEventListener('focus', refresh);
    };
  }, [userId, locked, attempt, location, refresh]);

  const bill = check?.owner === userId ? check.bill : null;
  const loading = check?.owner !== userId || check.route !== location.key || check.attempt !== attempt || check.pending;
  const error = !loading && !bill ? 'Impossible de vérifier l’abonnement. La saisie manuelle reste disponible.' : null;
  const active = bill?.status === 'active' && bill.mode !== 'disabled';
  return <BillingContext.Provider value={{ bill, services, error, loading, refresh }}>
    <CapabilityContext.Provider value={{
      ...services,
      ai: services.ai && active && bill.canGenerate,
      serverSpeech: services.serverSpeech && active && bill.canTranscribe,
    }}>
      {children}
    </CapabilityContext.Provider>
  </BillingContext.Provider>;
}
