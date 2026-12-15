import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, type AppContext } from '../src/api/app.js';
import { readConfig } from '../src/config/env.js';
import { registerAudio } from '../src/operations/audio.js';
import { activityReport, supportReport } from '../src/operations/analytics.js';
import { registerOperations } from '../src/operations/routes.js';

const apps: FastifyInstance[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const app of apps.splice(0)) await app.close();
});

async function start(env: NodeJS.ProcessEnv = {}) {
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', request);
  const config = readConfig({
    STELIA_REGISTRATION: 'true', STELIA_PILOT: 'true', STELIA_MINUTES: '1',
    STT_ENDPOINT: 'https://speech.example.test/v1', STT_MODEL: 'mock-model', STT_API_KEY: 'test-key',
    ...env,
  });
  let context!: AppContext;
  const app = await createApp({
    databasePath: ':memory:', registrationOpen: config.registrationOpen, pilotMode: config.pilotMode,
    publicFeatures: config.publicFeatures, monthlyMinutes: config.monthlyMinutes,
    registerExtras: async (api, ctx) => {
      context = ctx;
      registerOperations(api, ctx, config);
      await registerAudio(api, ctx.auth, ctx.budget, config.transcription);
    },
  });
  apps.push(app);
  async function register(username: string) {
    const response = await app.inject({
      method: 'POST', url: '/api/auth/register', payload: { username, password: 'testing-password' },
    });
    expect(response.statusCode).toBe(201);
    return { cookie: String(response.headers['set-cookie']).split(';')[0]!, 'x-stelia-user': response.json().user.id as string };
  }
  const headers = await register('test-account');
  const send = (payload: Buffer, key: string = randomUUID(), session: Record<string, string> = headers) =>
    app.inject({ method: 'POST', url: '/api/transcribe', payload, headers: {
      ...session, 'idempotency-key': key, 'content-type': 'audio/wav',
    } });
  return { app, headers, register, request, send, db: context.storage.database };
}

describe('Administrative operations', () => {
  it('isolates tickets by account, deduplicates active requests and refuses clinical free text', async () => {
    const { app, headers, register, db } = await start();
    const other = await register('another-account');
    const url = '/api/support';
    const payload = { topic: 'account' };
    const open = () => app.inject({ method: 'POST', url, headers, payload });
    expect((await app.inject(url)).statusCode).toBe(401);
    expect((await app.inject({ url, headers: { ...headers, cookie: other.cookie } })).statusCode).toBe(409);
    for (const invalid of [{ topic: 'Texte libre' }, { ...payload, text: 'Texte libre' }]) {
      const response = await app.inject({ method: 'POST', url, headers, payload: invalid });
      expect(response.statusCode).toBe(400);
      expect(response.body).not.toContain('Texte libre');
    }
    const created = await open();
    expect(created.statusCode).toBe(201);
    const repeated = await open();
    expect(repeated.statusCode).toBe(200);
    expect(repeated.json()).toEqual(created.json());
    const { id } = created.json();
    db.prepare('UPDATE support_requests SET closed=?, response=? WHERE id=?')
      .run(new Date().toISOString(), 'Réponse de test', id);
    expect((await app.inject({ url, headers: other })).json()).toEqual([]);
    expect((await app.inject({ url, headers })).json()).toEqual([{
      id, topic: 'account', opened: expect.any(String), response: 'Réponse de test', closed: expect.any(String),
    }]);
    const reopened = await open();
    expect(reopened.statusCode).toBe(201);
    expect(reopened.json().id).not.toBe(id);
    expect(supportReport(db)).toEqual([{
      topic:'account', total:2, answered:1, repeated_within_week:1, hours:0,
    }]);
  });

  it('computes monthly API reuse and high cost without exporting identifiers or void charges', async () => {
    const {db} = await start();
    const put = db.prepare('INSERT INTO api_usage VALUES (?,?,?,?,?,?,?)');
    const insert = (user:string, month:number, units:number, state='completed') =>
      put.run(randomUUID(), user, randomUUID(), 'audio', units, state, Date.UTC(2026,month,5));
    insert('a',0,60);
    insert('a',1,30);
    insert('a',1,30);
    insert('b',1,120,'uncertain');
    insert('b',1,600,'void');
    insert('a',3,60);
    expect(activityReport(db,{perMinute:1,perReport:1,retryFactor:1})).toEqual([
      {month:'2026-01',active:1,also_previous_month:0,mean_eur:1,p95_eur:1},
      {month:'2026-02',active:2,also_previous_month:1,mean_eur:1.5,p95_eur:2},
      {month:'2026-04',active:1,also_previous_month:0,mean_eur:1,p95_eur:1},
    ]);
  });

  it('keeps aggregated counts and time by month, price and event and hides storage errors', async () => {
    const { app, headers, db } = await start({ STELIA_METRICS: 'true', STELIA_PRICE_CENTS: '2490' });
    expect((await app.inject('/api/service')).json()).toEqual({ available: true, metrics: true });
    const post = (payload: object) => app.inject({ method: 'POST', url: '/api/metrics', headers, payload });
    for (const invalid of [{ event: 'autre' }, { event: 'export', text: 'Texte libre' },
      { event: 'export', seconds: -1 }, { event: 'export', seconds: 86401 }]) {
      expect((await post(invalid)).statusCode).toBe(400);
    }
    for (const seconds of [23, 17]) expect((await post({ event: 'export', seconds })).statusCode).toBe(204);
    expect(db.prepare('SELECT * FROM pilot_totals').all()).toEqual([{
      month: expect.stringMatching(/^\d{4}-\d{2}$/), price: 2490, event: 'export', count: 2, seconds: 40,
    }]);
    db.exec('PRAGMA query_only=ON');
    const unavailable = await app.inject('/api/service');
    expect(unavailable.statusCode).toBe(503);
    expect(unavailable.json()).toEqual({ available: false, metrics: false });
  });

  it('leaves statistics and unapproved speech disabled even with provider credentials', async () => {
    const { app, headers, request, send, db } = await start();
    expect((await app.inject('/api/capabilities')).json().serverSpeech).toBe(false);
    const metric = await app.inject({ method: 'POST', url: '/api/metrics', headers, payload: { event: 'help' } });
    expect(metric.statusCode).toBe(404);
    expect(db.prepare('SELECT * FROM pilot_totals').all()).toEqual([]);
    expect((await send(wav())).statusCode).toBe(404);
    expect(request).not.toHaveBeenCalled();
  });
});

function wav(samples = 16000) {
  const bytes = Buffer.alloc(44 + samples * 2);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(16000, 24);
  bytes.writeUInt32LE(32000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(samples * 2, 40);
  return bytes;
}

describe('Server speech adapter', () => {
  it('refuses untrusted sessions, noncanonical WAV, missing operation keys and forged lengths before reserving', async () => {
    const { headers, send, request, db } = await start({ STT_APPROVED: 'true' });
    expect((await send(wav(), randomUUID(), {})).statusCode).toBe(401);
    expect((await send(wav(), randomUUID(), { ...headers, 'x-stelia-user': randomUUID() })).statusCode).toBe(409);
    expect((await send(wav(), '')).statusCode).toBe(400);
    const stereo = wav(), metadata = wav(), forged = wav(), wrongRate = wav();
    stereo.writeUInt16LE(2, 22);
    metadata.write('LIST', 36);
    forged.writeUInt32LE(0, 40);
    wrongRate.writeUInt32LE(44100, 24);
    for (const invalid of [Buffer.alloc(10), wav(0), wav().subarray(1), stereo, metadata, forged, wrongRate]) {
      const response = await send(invalid);
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('INVALID_AUDIO');
    }
    expect(request).not.toHaveBeenCalled();
    expect(db.prepare('SELECT * FROM api_usage').all()).toEqual([]);
  });

  it('forwards only WAV, language and model, charges sample duration once and rejects exhausted quota', async () => {
    const { app, send, request, db } = await start({ STT_APPROVED: 'true' });
    expect((await app.inject('/api/capabilities')).json().serverSpeech).toBe(true);
    request.mockResolvedValueOnce(Response.json({ text: ' Dictée simulée ', internal: 'À ignorer' }));
    const key = randomUUID();
    const audio = wav(16000 * 59 + 1);
    const response = await send(audio, key);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ text: 'Dictée simulée' });
    const [url, options] = request.mock.calls[0]!;
    expect(url).toBe('https://speech.example.test/v1');
    const body = options!.body as FormData;
    expect([...body.keys()].sort()).toEqual(['file', 'language', 'model']);
    expect(body.get('language')).toBe('fr');
    expect(body.get('model')).toBe('mock-model');
    const file = body.get('file') as File;
    expect(file.name).toBe('dictation.wav');
    expect(file.type).toBe('audio/wav');
    expect(Buffer.from(await file.arrayBuffer()).equals(audio)).toBe(true);
    const rows = db.prepare('SELECT id, kind, units, state FROM api_usage').all();
    expect(rows).toEqual([{ id: expect.any(String), kind: 'audio', units: 60, state: 'completed' }]);
    expect(rows[0]!.id).not.toBe(key);
    expect(options).toMatchObject({
      method: 'POST', redirect: 'error',
      headers: { Authorization: 'Bearer test-key', 'Idempotency-Key': rows[0]!.id },
    });
    expect((await send(audio, key)).statusCode).toBe(409);
    expect((await send(wav())).statusCode).toBe(429);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('refuses valid audio before provider contact without an entitlement', async () => {
    const { request, send } = await start({ STT_APPROVED: 'true', STELIA_PILOT: 'false' });
    expect((await send(wav())).statusCode).toBe(402);
    expect(request).not.toHaveBeenCalled();
  });

  it('keeps uncertain calls reserved and does not expose a failed or invalid provider response', async () => {
    const { request, send, db } = await start({ STT_APPROVED: 'true' });
    request.mockRejectedValueOnce(new Error('Contenu confidentiel'))
      .mockResolvedValueOnce(new Response('Contenu confidentiel', { status: 500 }))
      .mockResolvedValueOnce(Response.json({ text: ' ' }))
      .mockResolvedValueOnce(Response.json({ text: 'Contenu confidentiel', extra: 'x'.repeat(1_000_000) }));
    for (let i = 0; i < 4; i++) {
      const key = randomUUID();
      const failed = await send(wav(), key);
      expect(failed.statusCode).toBe(502);
      expect(failed.json().error.code).toBe('TRANSCRIPTION_FAILED');
      expect(failed.body).not.toContain('Contenu confidentiel');
      expect((await send(wav(), key)).statusCode).toBe(409);
    }
    expect(request).toHaveBeenCalledTimes(4);
    expect(db.prepare("SELECT COUNT(*) AS n FROM api_usage WHERE state='uncertain'").get()?.n).toBe(4);
  });
});
