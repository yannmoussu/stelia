import { describe, expect, it } from 'vitest';
import { BillingSchema, CapabilitiesSchema, PilotMetricSchema, RecoverSchema, RegisterSchema, SupportRequestSchema } from './index.js';

describe('public and administrative contracts', () => {
  it('distinguishes registration and password recovery', () => {
    const data = { username:'exemple', password:'mot-de-passe-de-test' };
    expect(RegisterSchema.safeParse(data).success).toBe(true);
    expect(RecoverSchema.safeParse(data).success).toBe(false);
    expect(RecoverSchema.safeParse({ ...data, recoveryCode:'test' }).success).toBe(true);
    expect(RegisterSchema.safeParse({ ...data, password:'short' }).success).toBe(false);
  });

  it('accepts only technical fields in support requests and metrics', () => {
    expect(SupportRequestSchema.safeParse({ topic:'speech', text:'contenu' }).success).toBe(false);
    expect(PilotMetricSchema.safeParse({ event:'first_export', seconds:3, patientId:'test' }).success).toBe(false);
    expect(PilotMetricSchema.safeParse({ event:'first_export', seconds:3 }).success).toBe(true);
  });

  it('rejects credentials in public configuration and incomplete access rights', () => {
    const features = { speech:false, serverSpeech:false, ai:false, monthlyMinutes:600, monthlyGenerations:120,
      priceCents:1990, registration:true, billing:false, pilot:true };
    expect(CapabilitiesSchema.safeParse(features).success).toBe(true);
    expect(CapabilitiesSchema.safeParse({ ...features, apiKey:'fake' }).success).toBe(false);
    expect(BillingSchema.safeParse({ status:'active' }).success).toBe(false);
  });
});
