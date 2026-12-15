import { afterEach, describe, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import { consultationId, secondConsultationId, userId } from '../test/fixtures';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

function intercept(metrics: boolean) {
  const events: unknown[] = [];
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (url === '/api/service') return Response.json({ available: true, metrics });
    events.push(JSON.parse(String(init.body)));
    return new Response(null, { status: 204 });
  });
  vi.stubGlobal('fetch', fetch);
  return { fetch, events };
}

describe('pilot metrics', () => {
  it('times one first export per dossier created in the current page and never transmits dossier IDs', async () => {
    const { fetch, events } = intercept(true);
    const { measureConsultation } = await import('./measure');
    const now = vi.spyOn(performance, 'now');
    now.mockReturnValue(0);
    measureConsultation(userId, consultationId, 'start');
    now.mockReturnValue(1_000);
    measureConsultation(userId, secondConsultationId, 'start');
    measureConsultation('other-account', consultationId, 'export');
    measureConsultation(userId, 'older-dossier', 'export');
    now.mockReturnValue(2_900);
    measureConsultation(userId, secondConsultationId, 'export');
    now.mockReturnValue(5_100);
    measureConsultation(userId, consultationId, 'export');
    measureConsultation(userId, consultationId, 'export');
    now.mockRestore();
    await waitFor(() => expect(events).toHaveLength(9));
    expect(events.filter((value) => (value as { event: string }).event === 'first_export')).toEqual([
      { event: 'first_export', seconds: 2 },
      { event: 'first_export', seconds: 5 },
    ]);
    for (const [url, init] of fetch.mock.calls) {
      expect(['/api/service', '/api/metrics']).toContain(url);
      expect(init.referrerPolicy).toBe('no-referrer');
      expect(JSON.stringify(init)).not.toContain(consultationId);
      expect(JSON.stringify(init)).not.toContain(secondConsultationId);
    }
  });

  it('records only the result of feedback and keeps guide questions local', async () => {
    const fetch = vi.fn(async (url: string, _init: RequestInit) => {
      if (url === '/api/service') return Response.json({ available:true, metrics:true });
      if (url === '/api/auth/session') return Response.json({ user: { id:userId, username:'test' } });
      return new Response(null,{status:204});
    });
    vi.stubGlobal('fetch',fetch);
    const {rateGuide}=await import('./measure');
    rateGuide(false);
    await waitFor(()=>expect(fetch).toHaveBeenCalledTimes(3));
    expect(fetch.mock.calls[2]).toEqual(['/api/metrics',expect.objectContaining({
      body: JSON.stringify({event:'unresolved'}), referrerPolicy:'no-referrer',
    })]);
  });

  it('does not send events when service metrics are disabled', async () => {
    const { fetch } = intercept(false);
    const { measureConsultation } = await import('./measure');
    measureConsultation(userId, consultationId, 'start');
    measureConsultation(userId, consultationId, 'export');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/service', expect.objectContaining({ referrerPolicy: 'no-referrer' }));
  });
});
