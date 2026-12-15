import { createContext, useContext } from 'react';
import type { Capabilities } from '@stelia/contracts';
export { CapabilitiesSchema as capabilitiesSchema, type Capabilities } from '@stelia/contracts';

export const unavailable: Capabilities = {
  monthlyMinutes: 600, monthlyGenerations: 120,
  ai: false, speech: false, serverSpeech: false, priceCents: 1990, registration: false, billing: false, pilot: false,
};
export const CapabilityContext = createContext<Capabilities>(unavailable);
export const useCapabilities = () => useContext(CapabilityContext);
