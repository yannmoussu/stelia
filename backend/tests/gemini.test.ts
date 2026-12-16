import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyMedicalReport } from '@stelia/contracts';
import { randomUUID } from 'node:crypto';
import { createApp } from '../src/api/app.js';
import { hashPassword } from '../src/auth/password.js';
import { GeminiAIService } from '../src/services/gemini.service.js';

const key = 'synthetic-key-for-tests-only';
const service = new GeminiAIService(key);
const transcript = 'Cas fictif. De loin OD 7/10, OG 5/10. Pas de diplopie.';
const report = createEmptyMedicalReport();
report.bilan_sensoriel.acuite_visuelle.vision_lointaine = { od: '7/10', og: '5/10' };
report.contexte.signes_fonctionnels = 'Pas de diplopie.';
const text = JSON.stringify(report);
const candidate = (value: string, finishReason = 'STOP') => ({
  candidates: [{ finishReason, content: { parts: [{ text: value }] } }],
});

afterEach(() => vi.unstubAllGlobals());

describe('Gemini developer adapter', () => {
  it('uses the pinned model and schema, sends the key only in a header and ignores thought parts', async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({
      candidates: [{ finishReason: 'STOP', content: { parts: [
        { text: 'internal', thought: true }, { text: text.slice(0, 40) }, { text: text.slice(40) },
      ] } }],
    }));
    vi.stubGlobal('fetch', fetch);
    expect(await service.structureTranscript(transcript)).toEqual(report);
    expect(fetch).toHaveBeenCalledOnce();
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent');
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', headers: { 'x-goog-api-key': key } });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.stringify(service)).not.toContain(key);
    expect(String(init.body)).not.toContain(key);
    const body = JSON.parse(String(init.body));
    expect(body.contents).toEqual([{ role: 'user', parts: [{ text: transcript }] }]);
    expect(body.systemInstruction.parts[0].text).not.toContain(transcript);
    expect(body.generationConfig).toMatchObject({ responseMimeType: 'application/json',
      responseJsonSchema: { additionalProperties: false, required: Object.keys(report) } });
    expect(body.generationConfig.responseJsonSchema.properties).not.toHaveProperty('patient');
  });

  it.each([
    { promptFeedback: { blockReason: 'SAFETY' } }, { candidates: [] },
    candidate(text, 'MAX_TOKENS'), candidate(text, 'SAFETY'), candidate('not JSON'),
    candidate(JSON.stringify({ ...report, patient: 'extra' })), candidate('{}'),
    candidate(JSON.stringify({ ...report, conclusion: { ...report.conclusion, suivi: 'a'.repeat(4001) } })),
    { ...candidate(text), promptFeedback: { blockReason: 'OTHER' } },
  ])('refuses incomplete, blocked or invalid output %#', async response => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(response)));
    await expect(service.structureTranscript(transcript)).rejects.toMatchObject({ code: 'AI_INVALID_RESPONSE' });
  });

  it.each([
    [400, 'AI_REQUEST_REJECTED'], [403, 'AI_ACCESS_DENIED'], [429, 'AI_RATE_LIMIT'], [503, 'AI_UNAVAILABLE'],
  ] as const)('handles HTTP %i without retrying or forwarding private diagnostics', async (status, code) => {
    const fetch = vi.fn(async () => new Response(key + transcript, { status }));
    vi.stubGlobal('fetch', fetch);
    const failure = await service.structureTranscript(transcript).catch((error: Error) => error);
    expect(failure).toMatchObject({ code });
    expect(String(failure)).not.toContain(key);
    expect(String(failure)).not.toContain(transcript);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it.each([[429, true], [403, true], [503, false]] as const)(
    'protects private data and allows a user retry only on a definite rejection (%i)', async (status, canRetry) => {
      const fetch = vi.fn<typeof globalThis.fetch>()
        .mockResolvedValueOnce(new Response('private diagnostics', { status }))
        .mockResolvedValueOnce(Response.json(candidate(text)));
      vi.stubGlobal('fetch', fetch);
      const id = randomUUID();
      const password = 'example-password-only';
      const app = await createApp({
        users: [{ id, username: 'demo', passwordHash: await hashPassword(password) }],
        databasePath: ':memory:', pilotMode: true, aiService: service, monthlyGenerations: 1,
      });
      try {
        const session = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'demo', password } });
        const headers = { cookie: String(session.headers['set-cookie']).split(';')[0]!, 'x-stelia-user': id };
        const created = await app.inject({ method: 'POST', url: '/api/consultations', headers, payload: {
          patient: { nom: 'Fictif-test', prenom: null, date_naissance: null },
          consultationType: 'assessment', consultationDate: '2026-03-01', transcript, notes: 'Note-confidentielle',
        } });
        expect(created.statusCode).toBe(201);
        const url = '/api/consultations/' + created.json().id;
        const generate = () => app.inject({ method: 'POST', url: url + '/structure', headers, payload: { expectedRevision: 1 } });
        const first = await generate();
        expect(first.statusCode).toBe(status === 429 ? 429 : 502);
        expect(first.body).not.toContain('private diagnostics');
        expect(fetch).toHaveBeenCalledOnce();
        expect(String(fetch.mock.calls[0]![1]?.body)).not.toMatch(/Fictif-test|Note-confidentielle/);
        expect((await app.inject({ url, headers })).json()).toMatchObject({ transcript, revision: 1, reportProposal: null });
        const retry = await generate();
        expect(retry.statusCode).toBe(canRetry ? 200 : 409);
        expect(fetch).toHaveBeenCalledTimes(canRetry ? 2 : 1);
        if (canRetry) expect(retry.json()).toMatchObject({
          validatedReport: null, reportProposal: { data: report, provider: 'Google Gemini', model: service.model },
        });
      } finally { await app.close(); }
    },
  );

  it('rejects missing credentials and header injection before sending anything', () => {
    for (const value of ['', ' ', key + '\r\nX-Test: value']) expect(() => new GeminiAIService(value)).toThrow(/Clé/);
  });
});
