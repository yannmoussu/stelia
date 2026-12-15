import { z } from 'zod';
import { SessionSchema } from '@stelia/contracts';
import { request, requestWithoutResponse } from '../services/http';

const service = z.object({ available: z.boolean(), metrics: z.boolean() });
const options = { timeoutMs: 4000, referrerPolicy: 'no-referrer' } as const;
export const serviceStatus = () => request('/service', service, options);
type PilotEvent = 'start' | 'correction' | 'first_export' | 'export' | 'checkout' | 'help' | 'resolved' | 'unresolved';
let enabled: Promise<boolean> | undefined;
function metricsEnabled() {
  enabled ??= serviceStatus().then(result => result.metrics).catch(() => false);
  return enabled;
}

// Only counts and elapsed time. Failures must never interrupt a consultation.
export function measure(userId: string, event: PilotEvent, durationSeconds?: number) {
  void metricsEnabled().then(active => {
    if (!active) return;
    const seconds = durationSeconds === undefined ? undefined : Math.min(86400, Math.max(0, Math.round(durationSeconds)));
    return requestWithoutResponse('/metrics', {
      ...options, method: 'POST', headers: { 'X-Stelia-User': userId }, body: JSON.stringify({ event, seconds }),
    });
  }).catch(() => undefined);
}

// No account lookup until a visitor chooses to rate a guide on an instrumented instance.
export function rateGuide(helpful: boolean) {
  void metricsEnabled().then(async active => {
    if (!active) return;
    const { user } = await request('/auth/session', SessionSchema, options);
    measure(user.id, helpful ? 'resolved' : 'unresolved');
  }).catch(() => undefined);
}

// Local to this page. A refresh starts a new session. Dossier IDs are only
// in-memory lookup keys, never part of requests or the browser's storage.
const started = new Map<string, { owner: string; at: number }>();

export function measureConsultation(userId: string, consultationId: string, event: 'start' | 'export') {
  measure(userId, event);
  const now = performance.now();
  void metricsEnabled().then(active => {
    if (!active) return;
    if (event === 'start') {
      started.set(consultationId, { owner: userId, at: now });
      return;
    }
    const start = started.get(consultationId);
    if (!start || start.owner !== userId) return;
    started.delete(consultationId);
    measure(userId, 'first_export', (now - start.at) / 1000);
  });
}
