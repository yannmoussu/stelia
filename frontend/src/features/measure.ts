import { z } from 'zod';
import { request, requestWithoutResponse } from '../services/http';

const service = z.object({ available: z.boolean(), metrics: z.boolean() });
export const serviceStatus = () => request('/service', service, { timeoutMs: 4000 });
type PilotEvent = 'start' | 'correction' | 'export' | 'checkout' | 'help' | 'resolved';
let enabled: Promise<boolean> | undefined;

// Only counts and elapsed time. Failures must never interrupt a consultation.
export function measure(userId: string, event: PilotEvent, durationSeconds?: number) {
  enabled ??= serviceStatus().then(result => result.metrics).catch(() => false);
  void enabled.then(active => {
    if (!active) return;
    const seconds = durationSeconds === undefined ? undefined : Math.min(86400, Math.max(0, Math.round(durationSeconds)));
    return requestWithoutResponse('/metrics', {
      method: 'POST', headers: { 'X-Stelia-User': userId }, body: JSON.stringify({ event, seconds }), timeoutMs: 4000,
    });
  }).catch(() => undefined);
}
