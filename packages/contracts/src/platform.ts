import { z } from 'zod';

// A QR code carries only a short-lived rendezvous token, never a session or a patient identifier.
export const PairingTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const PairingTargetSchema = z.strictObject({ consultationId: z.uuid() });
export const PairingClaimSchema = z.strictObject({ token: PairingTokenSchema });
export const PairingSchema = PairingClaimSchema.extend({ id: z.uuid(), expiresIn: z.int().positive() });
export const PairingStateSchema = z.strictObject({ state: z.enum(['waiting', 'claimed', 'expired']) });
export const SyncVersionSchema = z.strictObject({ revision: z.int().nonnegative() });
export type Pairing = z.infer<typeof PairingSchema>;

export const CapabilitiesSchema = z.strictObject({
  ai: z.boolean(), speech: z.boolean(), serverSpeech: z.boolean(),
  localGemini: z.literal(true).optional(),
  priceCents: z.number().int().positive(),
  monthlyGenerations: z.number().int().nonnegative(),
  monthlyMinutes: z.number().int().nonnegative(),
  registration: z.boolean(), billing: z.boolean(), pilot: z.boolean(),
});

const quota = z.strictObject({ used: z.int().nonnegative(), limit: z.int().nonnegative() });
export const BillingSchema = z.strictObject({
  mode: z.enum(['pilot', 'stripe', 'disabled']),
  status: z.enum(['active', 'past_due', 'inactive', 'canceled']),
  canGenerate: z.boolean(), canTranscribe: z.boolean(), testMode: z.boolean(),
  canCheckout: z.boolean(), canManage: z.boolean(), cancelAtPeriodEnd: z.boolean(),
  renewsAt: z.iso.datetime().nullable(), resetsAt: z.iso.datetime(),
  generations: quota, minutes: quota,
});

export const SupportTopicSchema = z.enum(['billing','incident','account','export','speech','other']);
export const SupportRequestSchema = z.strictObject({ topic: SupportTopicSchema });
export const SupportHistorySchema = z.array(SupportRequestSchema.extend({
  id: z.uuid(), opened: z.iso.datetime(), response: z.string().max(1000).nullable(), closed: z.iso.datetime().nullable(),
}));
export const ServiceStatusSchema = z.strictObject({ available: z.boolean(), metrics:z.boolean() });
export const PilotMetricSchema = z.strictObject({
  event: z.enum(['start','export','first_export','correction','help','resolved','unresolved','checkout']),
  seconds: z.number().int().min(0).max(86400).optional(),
});

export type Billing = z.infer<typeof BillingSchema>;
export type Capabilities = z.infer<typeof CapabilitiesSchema>;
export type PilotEvent = z.infer<typeof PilotMetricSchema>['event'];
export type SupportTopic = z.infer<typeof SupportTopicSchema>;
