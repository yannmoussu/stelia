import { config } from 'zod';

// Initialize before importing contract schemas. The hosted app disallows eval.
config({ jitless: true });
