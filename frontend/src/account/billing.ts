import { createContext, useContext } from 'react';
import { z } from 'zod';
import type { Capabilities } from '../features/capabilities';
import { request } from '../services/http';

import { BillingSchema as schema, type Billing } from '@stelia/contracts';
export type { Billing } from '@stelia/contracts';

export type BillingAction = 'checkout' | 'portal';
export interface BillingState {
  bill: Billing | null;
  services: Capabilities;
  error: string | null;
  loading: boolean;
  refresh: () => void;
}

export const BillingContext = createContext<BillingState | null>(null);
export function useBilling() {
  const state = useContext(BillingContext);
  if (!state) throw new Error('BillingProvider absent');
  return state;
}

export function readBilling(userId: string, signal: AbortSignal) {
  return request('/billing', schema, { headers: { 'X-Stelia-User': userId }, signal, timeoutMs: 8_000 });
}

export function stripeSession(action: BillingAction, userId: string, signal: AbortSignal) {
  const host = action === 'checkout' ? 'checkout.stripe.com' : 'billing.stripe.com';
  const allowedUrl = z.url().refine(value => {
    const url = new URL(value);
    return url.origin === 'https://' + host && !url.username && !url.password;
  });
  return request('/billing/' + action, z.object({ url: allowedUrl }), {
    method: 'POST', headers: { 'X-Stelia-User': userId }, signal,
  });
}
