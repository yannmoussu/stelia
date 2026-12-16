import { PairingSchema, PairingStateSchema, PairingTargetSchema, PairingTokenSchema } from '@stelia/contracts';
import { request, requestWithoutResponse } from '../services/http';

const context = (owner: string, signal?: AbortSignal) => ({
  headers: { 'X-Stelia-User': owner }, signal, timeoutMs: 8000, referrerPolicy: 'no-referrer' as const,
});

export const pairing = {
  issue: (owner: string, consultationId: string, signal: AbortSignal) =>
    request('/pairings', PairingSchema, { ...context(owner, signal), method:'POST', body:JSON.stringify({ consultationId }) }),
  claim: (owner: string, token: string, signal: AbortSignal) =>
    request('/pairings/claim', PairingTargetSchema, { ...context(owner, signal), method:'POST', body:JSON.stringify({ token }) }),
  status: (owner: string, id: string, signal: AbortSignal) =>
    request('/pairings/' + encodeURIComponent(id), PairingStateSchema, context(owner, signal)),
  cancel: (owner: string, id: string) =>
    requestWithoutResponse('/pairings/' + encodeURIComponent(id), { ...context(owner), method:'DELETE', keepalive:true }),
};

export function phoneDevice() {
  return /iPhone|iPod|Android.*Mobile|Windows Phone/i.test(navigator.userAgent)
    || !!window.matchMedia?.('(pointer: coarse) and (max-width: 760px)').matches;
}

// A fragment never goes into a document request. Never navigate to an arbitrary scanned URL.
export function readPairingLink(value: string) {
  const prefix = window.location.origin + '/dicter#';
  if (!value.startsWith(prefix)) return null;
  const token = PairingTokenSchema.safeParse(value.slice(prefix.length));
  return token.success ? token.data : null;
}
