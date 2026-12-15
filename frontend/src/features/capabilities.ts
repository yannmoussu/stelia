import { createContext, useContext } from 'react';
import { z } from 'zod';

export const capabilitiesSchema = z.object({
  monthlyGenerations: z.number().int().nonnegative().default(120), monthlyMinutes: z.number().int().nonnegative().default(600),
  ai: z.boolean(), speech: z.boolean(), serverSpeech: z.boolean(),
  priceCents: z.number().int().positive(), registration: z.boolean(), billing: z.boolean(), pilot: z.boolean(),
});
export type Capabilities = z.infer<typeof capabilitiesSchema>;
export const unavailable: Capabilities = {
  monthlyMinutes: 600, monthlyGenerations: 120,
  ai: false, speech: false, serverSpeech: false, priceCents: 1990, registration: false, billing: false, pilot: false,
};
export const CapabilityContext = createContext<Capabilities>(unavailable);
export const useCapabilities = () => useContext(CapabilityContext);
