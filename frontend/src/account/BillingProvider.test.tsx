import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthContext';
import { useAuth } from '../auth/context';
import { CapabilityContext, unavailable, useCapabilities } from '../features/capabilities';
import { userId } from '../test/fixtures';
import { BillingProvider } from './BillingProvider';
import { Account } from './Account';
import { measure } from '../features/measure';

vi.mock('../features/measure', () => ({ measure: vi.fn() }));
import { stripeSession, useBilling, type Billing } from './billing';

const user = { id: userId, username: 'test-login' };
const active: Billing = {
  status:'active', mode:'stripe', testMode: true, cancelAtPeriodEnd: false,
  renewsAt:'2026-10-12T00:00:00.000Z', resetsAt:'2026-10-12T00:00:00.000Z',
  canCheckout:false, canManage:true, canGenerate:true, canTranscribe:false,
  minutes: { used: 600, limit: 600 }, generations: { used: 15, limit: 120 },
};

function Probe() {
  const { ai, serverSpeech } = useCapabilities();
  const { refresh, error } = useBilling();
  return <section>
    <p>{ai ? 'IA activée' : 'IA désactivée'}</p>
    <p>{serverSpeech ? 'Dictée activée' : 'Dictée désactivée'}</p>
    <input aria-label="Brouillon" />
    {error && <p role="alert">{error}</p>}
    <button onClick={refresh}>Actualiser</button>
  </section>;
}
function Protected({ account }: { account: boolean }) {
  const { session } = useAuth();
  return session && <BillingProvider>{account ? <Account /> : <Probe />}</BillingProvider>;
}
function mount(path = '/account', account = false) {
  return render(<MemoryRouter initialEntries={[path]}>
    <CapabilityContext.Provider value={{ ...unavailable, billing:true, ai:true, serverSpeech:true }}>
      <AuthProvider><Protected account={account} /></AuthProvider>
    </CapabilityContext.Provider>
  </MemoryRouter>);
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Account subscription permissions', () => {
  it('disables paid tools on network failure without clearing a manual draft, then restores only paid tools with a budget', async () => {
    let ok = false;
    const fetch = vi.fn(async (url: string) => {
      if (url === '/api/auth/session') return Response.json({ user });
      if (!ok) throw new TypeError('offline');
      return Response.json(active);
    });
    vi.stubGlobal('fetch', fetch);
    mount();
    await screen.findByRole('alert');
    expect(screen.getByText('IA désactivée')).toBeTruthy();
    const draft = screen.getByRole('textbox');
    fireEvent.change(draft, { target:{ value:'Ma saisie' } });
    ok = true;
    fireEvent.click(screen.getByRole('button'));
    await screen.findByText('IA activée');
    expect(screen.getByText('Dictée désactivée')).toBeTruthy();
    expect(screen.getByRole('textbox')).toHaveProperty('value', 'Ma saisie');
    expect(fetch).toHaveBeenCalledWith('/api/billing', expect.objectContaining({
      headers: expect.objectContaining({ 'X-Stelia-User': userId }),
    }));
  });

  it('does not trust checkout success and waits for a verified entitlement', async () => {
    let verified = false;
    const read = vi.fn(() => verified ? active : { ...active, status:'inactive', canGenerate:false });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(url.endsWith('/session') ? { user } : read())));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const tree = mount('/account?checkout=success');
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(screen.getByText('IA désactivée')).toBeTruthy();
    verified = true;
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    expect(screen.getByText('IA activée')).toBeTruthy();
    tree.unmount();
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('does not refetch quotas on window focus during a consultation', async () => {
    const read = vi.fn(() => active);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(url.endsWith('/session') ? { user } : read())));
    mount('/consultation/test');
    await screen.findByText('IA activée');
    await act(async () => { fireEvent.focus(window); });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('shows test checkout, preserves the support section on payment errors, and refreshes the portal on focus', async () => {
    let verified = false;
    const fetch = vi.fn(async (url: string) => {
      if (url.endsWith('/session')) return Response.json({ user });
      if (url.endsWith('/support')) return Response.json([]);
      if (url.endsWith('/checkout')) throw new TypeError('offline');
      return Response.json(verified ? { ...active, cancelAtPeriodEnd: true } :
        { ...active, status:'inactive', canManage:false, canCheckout:true, canGenerate:false });
    });
    vi.stubGlobal('fetch', fetch);
    mount('/account?checkout=cancel', true);
    const button = await screen.findByRole('button', { name:'Simuler l’abonnement' });
    expect(screen.getByText(/Aucun prélèvement réel/)).toBeTruthy();
    expect(screen.getByText(/quitté le paiement/)).toBeTruthy();
    fireEvent.click(button);
    expect(await screen.findByText(/Impossible d’ouvrir Stripe/)).toBeTruthy();
    expect(measure).toHaveBeenCalledWith(userId, 'checkout');
    expect(screen.getByRole('heading', { name:'Assistance' })).toBeTruthy();
    verified = true;
    await act(async () => { fireEvent.focus(window); });
    expect(await screen.findByText('Fin programmée')).toBeTruthy();
    expect(screen.queryByText(/Impossible d’ouvrir Stripe/)).toBeNull();
    expect(screen.getByRole('button', { name:'Gérer mon abonnement' })).toBeTruthy();
    expect(screen.queryByRole('button', { name:'Simuler l’abonnement' })).toBeNull();
    expect(screen.getByText('Quota atteint pour cette période.')).toBeTruthy();
  });

  it('accepts only Stripe’s HTTPS destinations for the selected action', async () => {
    const signal = new AbortController().signal;
    const fetch = vi.fn(async () => Response.json({ url: 'https://billing.stripe.com/p/local' }));
    vi.stubGlobal('fetch', fetch);
    await expect(stripeSession('portal', userId, signal)).resolves.toHaveProperty('url');
    await expect(stripeSession('checkout', userId, signal)).rejects.toMatchObject({ code:'INVALID_RESPONSE' });
    for (const url of ['http://checkout.stripe.com', 'https://checkout.stripe.com.example.test', 'https://user@checkout.stripe.com']) {
      fetch.mockResolvedValueOnce(Response.json({ url }));
      await expect(stripeSession('checkout', userId, signal)).rejects.toMatchObject({ code:'INVALID_RESPONSE' });
    }
    fetch.mockResolvedValueOnce(Response.json({ url:'https://checkout.stripe.com/c/pay' }));
    await expect(stripeSession('checkout', userId, signal)).resolves.toHaveProperty('url');
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/billing/checkout', expect.objectContaining({
      method:'POST', headers:expect.objectContaining({ 'X-Stelia-User':userId }),
    })));
  });
});
