import { config } from 'zod/v4';

// This is the browser entry point for Zod, including schemas in @stelia/contracts.
// Use Zod's interpreter so it never probes dynamic code under the hosted CSP.
config({ jitless: true });
export * from 'zod/v4';
