import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEmptyMedicalReport, ConsultationSchema, SessionSchema } from '@stelia/contracts';
import { createApp, type AppOptions } from '../src/api/app.js';
import { createPasswordHash, type UserAccount } from '../src/auth/auth.service.js';
import type { AIService } from '../src/services/ai.service.js';

let users: UserAccount[];
const apps: FastifyInstance[] = [];
const directories: string[] = [];
const password = 'test-password-long-enough';
const createInput = {
  patient: { nom: 'Alice', prenom: 'Martin', date_naissance: '1990-01-02' },
  consultationDate: '2026-10-12',
  consultationType: 'assessment',
  notes: 'Notes du formulaire',
};
const validAI: AIService = {
  provider: 'test', model: 'test-model',
  async structureTranscript() { return createEmptyMedicalReport(); },
};

beforeAll(async () => {
  users = [
    { id: '11111111-1111-4111-8111-111111111111', username: 'alice', passwordHash: await createPasswordHash(password) },
    { id: '22222222-2222-4222-8222-222222222222', username: 'bob', passwordHash: await createPasswordHash(password) },
  ];
});
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

async function app(options: Partial<AppOptions> = {}) {
  const instance = await createApp({ users, databasePath: ':memory:', pilotMode: true, ...options });
  apps.push(instance);
  return instance;
}
async function login(server: FastifyInstance, username = 'alice') {
  const response = await server.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });
  expect(response.statusCode).toBe(200);
  const { user } = SessionSchema.parse(response.json());
  const cookie = String(response.headers['set-cookie']).split(';')[0]!;
  return { cookie, 'x-stelia-user': user.id };
}
async function create(server: FastifyInstance, headers: { cookie: string }, transcript = '') {
  const response = await server.inject({ method: 'POST', url: '/api/consultations', headers, payload: { ...createInput, transcript } });
  expect(response.statusCode).toBe(201);
  return ConsultationSchema.parse(response.json());
}

describe('Same-account devices', () => {
  it('delivers the current validated PDF to another owner session and rejects stale or unreviewed content', async () => {
    const server = await app();
    const desktop = await login(server), phone = await login(server), other = await login(server, 'bob');
    const { id } = await create(server, desktop, 'privé');
    const url = '/api/consultations/' + id;
    const pdf = (expectedRevision: number, headers:Record<string,string> = phone) => server.inject({
      method:'POST', headers, url:url + '/pdf', payload:{expectedRevision},
    });
    expect((await pdf(1)).statusCode).toBe(409);
    const data = createEmptyMedicalReport();
    data.conclusion.synthese_clinique = 'Évaluation œil gauche · 5° ≥ 2 Δ.\n'.repeat(100);
    const reviewed = await server.inject({method:'POST', url:url+'/review', headers:desktop, payload:{ expectedRevision:1, source:'manual', data }});
    expect(reviewed.statusCode).toBe(200);
    expect((await pdf(2, {})).statusCode).toBe(401);
    expect((await pdf(2, other)).statusCode).toBe(404);
    expect((await pdf(2, {cookie:phone.cookie})).statusCode).toBe(409);
    expect((await pdf(1)).statusCode).toBe(409);
    const response = await pdf(2);
    expect(response.statusCode).toBe(200);
    expect(response.headers).toMatchObject({ 'content-type':'application/pdf', 'cache-control':'no-store' });
    expect(response.headers['content-disposition']).toContain('attachment');
    const content = response.rawPayload.toString('latin1');
    expect(content.startsWith('%PDF-')).toBe(true);
    expect(content.match(/\/Type \/Page\b/g)!.length).toBeGreaterThan(1);
    await server.inject({ method:'POST', url:url+'/transcript', headers:desktop, payload:{ transcript:'Modification', expectedRevision:2 } });
    expect((await pdf(3)).statusCode).toBe(409);
    data.conclusion.synthese_clinique = 'Caractère non couvert \u{20000}';
    await server.inject({method:'POST', url:url+'/review', headers:desktop, payload:{ expectedRevision:3, source:'manual', data }});
    expect((await pdf(4)).json().error.code).toBe('UNSUPPORTED_GLYPH');
  });

  it('only lets the owner pair a consultation, using an existing second session exactly once', async () => {
    const server = await app();
    const desktop = await login(server);
    const phone = await login(server);
    const other = await login(server, 'bob');
    const consultation = await create(server, desktop, 'confidential transcript');
    const url = '/api/pairings';
    const payload = { consultationId: consultation.id };
    expect((await server.inject({ method:'POST', url, headers:other, payload })).statusCode).toBe(404);
    const response = await server.inject({ method:'POST', url, headers:desktop, payload });
    expect(response.statusCode).toBe(201);
    expect(response.headers['cache-control']).toBe('no-store');
    const { id, token } = response.json();
    expect(response.json()).toEqual({ id, token:expect.stringMatching(/^[\w-]{43}$/), expiresIn:120000 });
    expect(response.body).not.toContain(consultation.id);
    const claim = (headers: Record<string,string>) =>
      server.inject({ method:'POST', url:url+'/claim', headers, payload:{ token } });
    expect((await claim({})).statusCode).toBe(401);
    expect((await claim({ cookie:phone.cookie })).statusCode).toBe(409);
    expect((await claim(other)).statusCode).toBe(410);
    const status = (headers: typeof desktop) => server.inject({ url:url+'/'+id, headers });
    expect((await status(other)).json()).toEqual({ state:'expired' });
    expect((await status(desktop)).json()).toEqual({ state:'waiting' });
    const results = await Promise.all([claim(phone), claim(phone)]);
    expect(results.map(r => r.statusCode).sort()).toEqual([200,410]);
    expect(results.find(r => r.statusCode === 200)!.json()).toEqual(payload);
    expect((await status(desktop)).json()).toEqual({ state:'claimed' });
  });

  it('revokes replaced, closed, expired and deleted links', async () => {
    let now = Date.now();
    const server = await app({ clock: () => new Date(now) });
    const headers = await login(server);
    const { id } = await create(server, headers);
    const issue = async () => (await server.inject({ method:'POST', url:'/api/pairings', headers, payload:{ consultationId:id } })).json();
    const claim = async (token:string) => (await server.inject({ method:'POST', url:'/api/pairings/claim', headers, payload:{ token } })).statusCode;
    const first = await issue(), second = await issue();
    expect(await claim(first.token)).toBe(410);
    await server.inject({ method:'DELETE', url:'/api/pairings/'+second.id, headers });
    expect(await claim(second.token)).toBe(410);
    const third = await issue();
    now += 120000;
    expect(await claim(third.token)).toBe(410);
    const fourth = await issue();
    await server.inject({ method:'DELETE', url:'/api/consultations/'+id, headers, payload:{ expectedRevision:1 } });
    expect(await claim(fourth.token)).toBe(404);
  });

  it('detects writes and deletions at a constant timestamp without returning any clinical content', async () => {
    const server = await app({ clock: () => new Date('2026-01-01') });
    const desktop = await login(server), phone = await login(server), other = await login(server, 'bob');
    const sync = (headers: typeof desktop, suffix = '') => server.inject({ url:'/api/sync'+suffix, headers });
    expect((await sync(desktop)).json()).toEqual({ revision:0 });
    const { id } = await create(server, phone);
    expect((await sync(desktop)).json()).toEqual({ revision:1 });
    expect((await sync(other,'/'+id)).statusCode).toBe(404);
    await server.inject({ method:'POST', url:'/api/consultations/'+id+'/transcript', headers:phone, payload:{ transcript:'Test', expectedRevision:1 } });
    expect((await sync(desktop,'/'+id)).json()).toEqual({ revision:2 });
    expect((await sync(desktop)).json()).toEqual({ revision:2 });
    await server.inject({ method:'DELETE', url:'/api/consultations/'+id, headers:phone, payload:{ expectedRevision:2 } });
    expect((await sync(desktop)).json()).toEqual({ revision:3 });
    expect((await sync(other)).json()).toEqual({ revision:0 });
    expect((await sync(desktop,'/'+id)).statusCode).toBe(404);
  });
});

describe('Authentication and actual application factory', () => {
  it('keeps health public and requires authentication for consultations', async () => {
    const server = await app();
    expect((await server.inject('/health')).json()).toEqual({ status: 'ok' });
    expect((await server.inject('/readyz')).json()).toEqual({ status: 'ready' });
    const response = await server.inject('/api/consultations');
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe('UNAUTHENTICATED');
  });

  it('issues HttpOnly strict cookies, accepts a bearer token and revokes logout sessions', async () => {
    const server = await app({ secureCookies: true });
    const response = await server.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'alice', password } });
    expect(response.headers['set-cookie']).toContain('HttpOnly');
    expect(response.headers['set-cookie']).toContain('SameSite=Strict');
    expect(response.headers['set-cookie']).toContain('Secure');
    const cookie = String(response.headers['set-cookie']).split(';')[0]!;
    const bearer = cookie.slice(cookie.indexOf('=') + 1);
    expect((await server.inject({ url: '/api/auth/session', headers: { authorization: `Bearer ${bearer}` } })).json()).toEqual({
      user: { id: '11111111-1111-4111-8111-111111111111', username: 'alice' },
    });
    expect((await server.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie } })).statusCode).toBe(204);
    expect((await server.inject({ url: '/api/auth/session', headers: { cookie } })).statusCode).toBe(401);
  });

  it('rejects invalid credentials generically and limits repeated login attempts', async () => {
    const server = await app();
    for (let index = 0; index < 5; index++) {
      const response = await server.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'unknown', password } });
      expect(response.statusCode).toBe(401);
      expect(response.json().error.code).toBe('INVALID_CREDENTIALS');
    }
    expect((await server.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'alice', password } })).statusCode).toBe(429);
  });

  it('does not erase Alice login failures after a successful Bob login on the same IP', async () => {
    const server = await app();
    for (let index = 0; index < 4; index++) {
      expect((await server.inject({ method: 'POST', url: '/api/auth/login', payload: {
        username: 'alice', password: 'incorrect-password',
      } })).statusCode).toBe(401);
      expect((await server.inject({ method: 'POST', url: '/api/auth/login', payload: {
        username: 'bob', password,
      } })).statusCode).toBe(200);
    }
    expect((await server.inject({ method: 'POST', url: '/api/auth/login', payload: {
      username: 'alice', password: 'incorrect-password',
    } })).statusCode).toBe(401);
    expect((await server.inject({ method: 'POST', url: '/api/auth/login', payload: {
      username: 'bob', password,
    } })).statusCode).toBe(429);
  });

  it('rejects unsafe browser origins for mutations', async () => {
    const server = await app();
    const headers = await login(server);
    const response = await server.inject({
      method: 'POST', url: '/api/consultations',
      headers: { ...headers, origin: 'https://untrusted.example' }, payload: createInput,
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('ORIGIN_FORBIDDEN');
  });
});

describe('Consultation contracts, identity and owner isolation', () => {
  it('refuses creation from a stale or unbound form even if another tab has a valid session', async () => {
    const server = await app();
    const alice = await login(server);
    const bob = await login(server, 'bob');
    for (const headers of [{ cookie: bob.cookie }, { ...alice, cookie: bob.cookie }]) {
      const request = await server.inject({ method: 'POST', url: '/api/consultations', headers, payload: createInput });
      expect(request.statusCode).toBe(409);
      expect(request.json().error.code).toBe('ACCOUNT_CHANGED');
    }
    expect((await server.inject({ url: '/api/consultations', headers: bob })).json()).toEqual([]);
    expect((await server.inject({ url: '/api/consultations', headers: { ...alice, cookie: bob.cookie } })).statusCode).toBe(409);
    await create(server, alice);
    expect((await server.inject({ url: '/api/consultations', headers: alice })).json()).toHaveLength(1);
  });

  it('pages only the owner summaries with a stable tie breaker and validates the cursor', async () => {
    const server = await app({ clock: () => new Date('2026-10-12T00:00:00Z') });
    const headers = await login(server);
    const ids = await Promise.all(Array.from({ length: 5 }, async () => (await create(server, headers, 'private')).id));
    await create(server, await login(server, 'bob'));
    const found: string[] = [];
    let cursor = '';
    for (const size of [2, 2, 1]) {
      const page = await server.inject({ url: '/api/consultations?limit=2' + (cursor ? '&cursor=' + cursor : ''), headers });
      expect(page.statusCode).toBe(200);
      const { items, nextCursor } = page.json();
      expect(items).toHaveLength(size);
      for (const item of items) {
        expect(item).not.toHaveProperty('transcript');
        expect(item).not.toHaveProperty('reportHistory');
        found.push(item.id);
      }
      cursor = nextCursor;
    }
    expect(cursor).toBeNull();
    expect(found).toEqual(ids.sort().reverse());
    for (const query of ['cursor=invalid', 'limit=0', 'limit=101', 'limit=2.5']) {
      expect((await server.inject({ url: '/api/consultations?' + query, headers })).statusCode).toBe(400);
    }
  });

  it('persists the actual form fields and lists summaries without clinical content', async () => {
    const server = await app();
    const headers = await login(server);
    const created = await create(server, headers);
    const found = await server.inject({ url: `/api/consultations/${created.id}`, headers });
    expect(found.json()).toMatchObject(createInput);
    expect(found.json().revision).toBe(1);
    const listed = (await server.inject({ url: '/api/consultations', headers })).json();
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: created.id, patient: createInput.patient });
    expect(listed[0]).not.toHaveProperty('transcript');
    expect(listed[0]).not.toHaveProperty('notes');
  });

  it('rejects invalid dates, empty names and unknown creation fields without a silent write', async () => {
    const server = await app();
    const headers = await login(server);
    for (const payload of [
      { ...createInput, patient: { ...createInput.patient, date_naissance: 'not-a-date' } },
      { ...createInput, patient: { ...createInput.patient, nom: '   ' } },
      { ...createInput, consultationDate: '2026-02-30' },
      { ...createInput, patientName: 'lost previously' },
      { ...createInput, status: 'completed' },
    ]) {
      const response = await server.inject({ method: 'POST', url: '/api/consultations', headers, payload });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('VALIDATION_ERROR');
    }
    expect((await server.inject({ url: '/api/consultations', headers })).json()).toEqual([]);
  });

  it('rejects arbitrary identity/status mutations and incomplete patient replacement', async () => {
    const server = await app();
    const headers = await login(server);
    const document = await create(server, headers);
    for (const payload of [
      { expectedRevision: 1, id: 'arbitrary' },
      { expectedRevision: 1, createdAt: 'now' },
      { expectedRevision: 1, status: 'garbage' },
      { expectedRevision: 1, patient: null },
      { expectedRevision: 1, patient: { nom: 'New' } },
      { expectedRevision: 1 },
    ]) {
      expect((await server.inject({ method: 'PATCH', url: `/api/consultations/${document.id}`, headers, payload })).statusCode).toBe(400);
    }
    expect((await server.inject({ url: `/api/consultations/${document.id}`, headers })).json()).toMatchObject(document);
  });

  it('scopes read, update, generation and deletion by owner without disclosing other dossiers', async () => {
    const server = await app({ aiService: validAI });
    const alice = await login(server);
    const bob = await login(server, 'bob');
    const document = await create(server, alice, 'Transcription');
    expect((await server.inject({ url: '/api/consultations', headers: bob })).json()).toEqual([]);
    for (const request of [
      { method: 'GET' as const, url: `/api/consultations/${document.id}` },
      { method: 'PATCH' as const, url: `/api/consultations/${document.id}`, payload: { expectedRevision: 1, notes: 'intrusion' } },
      { method: 'POST' as const, url: `/api/consultations/${document.id}/structure`, payload: { expectedRevision: 1 } },
      { method: 'DELETE' as const, url: `/api/consultations/${document.id}`, payload: { expectedRevision: 1 } },
    ]) expect((await server.inject({ ...request, headers: bob })).statusCode).toBe(404);
    expect((await server.inject({ url: `/api/consultations/${document.id}`, headers: alice })).json().revision).toBe(1);
  });

  it('uses compare-and-swap so competing writes cannot silently replace each other', async () => {
    const server = await app();
    const headers = await login(server);
    const document = await create(server, headers);
    const responses = await Promise.all(['first', 'second'].map((notes) =>
      server.inject({ method: 'PATCH', url: `/api/consultations/${document.id}`, headers, payload: { expectedRevision: 1, notes } })));
    expect(responses.map((response) => response.statusCode).sort()).toEqual([200, 409]);
    const saved = (await server.inject({ url: `/api/consultations/${document.id}`, headers })).json();
    expect(saved.revision).toBe(2);
    expect(saved.patient).toEqual(createInput.patient);
  });

  it('checks birth dates against the merged metadata rather than a partial patch', async () => {
    const server = await app();
    const headers = await login(server);
    const document = await create(server, headers);
    const response = await server.inject({ method: 'PATCH', url: `/api/consultations/${document.id}`, headers,
      payload: { expectedRevision: 1, consultationDate: '1980-01-01' } });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('INVALID_PATIENT_DATE');
    expect((await server.inject({ url: `/api/consultations/${document.id}`, headers })).json().revision).toBe(1);
  });

  it('requires an up-to-date revision for transcript save and deletion', async () => {
    const server = await app();
    const headers = await login(server);
    const document = await create(server, headers);
    expect((await server.inject({ method: 'POST', url: `/api/consultations/${document.id}/transcript`, headers,
      payload: { expectedRevision: 1, transcript: 'Saved words' } })).statusCode).toBe(200);
    expect((await server.inject({ method: 'POST', url: `/api/consultations/${document.id}/transcript`, headers,
      payload: { expectedRevision: 1, transcript: 'Stale words' } })).statusCode).toBe(409);
    expect((await server.inject({ method: 'DELETE', url: `/api/consultations/${document.id}`, headers,
      payload: { expectedRevision: 1 } })).statusCode).toBe(409);
    expect((await server.inject({ method: 'DELETE', url: `/api/consultations/${document.id}`, headers,
      payload: { expectedRevision: 2 } })).statusCode).toBe(204);
    expect((await server.inject({ url: `/api/consultations/${document.id}`, headers })).statusCode).toBe(404);
  });
});

describe('Durable SQLite storage and session credential versions', () => {
  it('retains consultations, ownership and login across restart, revoking sessions on password rotation', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'stelia-backend-'));
    directories.push(directory);
    const databasePath = join(directory, 'data.sqlite');
    const first = await app({ databasePath });
    const headers = await login(first);
    const document = await create(first, headers, 'Persistent transcript');
    await first.close();
    const second = await app({ databasePath });
    expect((await second.inject({ url: `/api/consultations/${document.id}`, headers })).json()).toMatchObject(document);
    const bob = await login(second, 'bob');
    expect((await second.inject({ url: '/api/consultations', headers: bob })).json()).toEqual([]);
    await second.close();
    const rotatedUsers = [{ ...users[0]!, passwordHash: await createPasswordHash('rotated-password-long-enough') }, users[1]!];
    const third = await app({ databasePath, users: rotatedUsers });
    expect((await third.inject({ url: '/api/auth/session', headers })).statusCode).toBe(401);
    const newLogin = await third.inject({ method: 'POST', url: '/api/auth/login', payload: {
      username: 'alice', password: 'rotated-password-long-enough',
    } });
    expect(newLogin.statusCode).toBe(200);
    const newHeaders = { cookie: String(newLogin.headers['set-cookie']).split(';')[0]! };
    expect((await third.inject({ url: `/api/consultations/${document.id}`, headers: newHeaders })).json().transcript).toBe('Persistent transcript');
  });
});

describe('AI proposal validation and human review', () => {
  it('locks clinical context after a proposal or human validation, allowing notes and equal context values', async () => {
    const server = await app({ aiService: validAI });
    const headers = await login(server);
    const document = await create(server, headers, 'Clinical source');
    const generated = await server.inject({ method: 'POST', url: `/api/consultations/${document.id}/structure`, headers,
      payload: { expectedRevision: 1 } });
    expect(generated.statusCode).toBe(200);
    const changes = [
      { patient: { ...createInput.patient, nom: 'Another patient' } },
      { consultationDate: '2026-10-13' },
      { consultationType: 'follow_up' },
    ];
    for (const change of changes) {
      const response = await server.inject({ method: 'PATCH', url: `/api/consultations/${document.id}`, headers,
        payload: { expectedRevision: 2, ...change } });
      expect(response.statusCode).toBe(409);
      expect(response.json().error.code).toBe('CONTEXT_LOCKED');
      expect((await server.inject({ url: `/api/consultations/${document.id}`, headers })).json()).toEqual(generated.json());
    }
    const notes = await server.inject({ method: 'PATCH', url: `/api/consultations/${document.id}`, headers,
      payload: { expectedRevision: 2, notes: 'Administrative note' } });
    expect(notes.statusCode).toBe(200);
    const sameContext = await server.inject({ method: 'PATCH', url: `/api/consultations/${document.id}`, headers,
      payload: { expectedRevision: 3, patient: createInput.patient, consultationDate: createInput.consultationDate,
        consultationType: createInput.consultationType } });
    expect(sameContext.statusCode).toBe(200);
    const data = createEmptyMedicalReport();
    data.conclusion.synthese_clinique = 'Human approved assessment';
    const reviewed = await server.inject({ method: 'POST', url: `/api/consultations/${document.id}/review`, headers,
      payload: { expectedRevision: 4, source: 'proposal', proposalId: generated.json().reportProposal.id, data } });
    expect(reviewed.statusCode).toBe(200);
    expect(reviewed.json().status).toBe('completed');
    for (const change of changes) {
      const response = await server.inject({ method: 'PATCH', url: `/api/consultations/${document.id}`, headers,
        payload: { expectedRevision: 5, ...change } });
      expect(response.statusCode).toBe(409);
      expect(response.json().error.code).toBe('CONTEXT_LOCKED');
      expect((await server.inject({ url: `/api/consultations/${document.id}`, headers })).json()).toEqual(reviewed.json());
    }
  });

  it('allows explicit manual validation and rejects an empty clinical synthesis', async () => {
    const server = await app();
    const headers = await login(server);
    const document = await create(server, headers, 'Manual source');
    const data = createEmptyMedicalReport();
    const empty = await server.inject({ method: 'POST', url: `/api/consultations/${document.id}/review`, headers,
      payload: { expectedRevision: 1, source: 'manual', data } });
    expect(empty.statusCode).toBe(400);
    expect(empty.json().error.code).toBe('INCOMPLETE_REPORT');
    data.conclusion.synthese_clinique = 'Compte rendu rédigé et validé par le professionnel';
    const response = await server.inject({ method: 'POST', url: `/api/consultations/${document.id}/review`, headers,
      payload: { expectedRevision: 1, source: 'manual', data } });
    expect(response.statusCode).toBe(200);
    const validated = ConsultationSchema.parse(response.json());
    expect(validated.patient).toEqual(createInput.patient);
    expect(validated.id).toBe(document.id);
    expect(validated.status).toBe('completed');
    expect(validated.reportProposal).toBeNull();
    expect(validated.validatedReport).toMatchObject({ provider: 'manual', model: 'human', sourceTranscript: 'Manual source', sourceRevision: 1 });
  });

  it('is explicitly disabled without configuration and never inserts fake clinical values', async () => {
    const server = await app();
    const headers = await login(server);
    const document = await create(server, headers, 'Text');
    const response = await server.inject({ method: 'POST', url: `/api/consultations/${document.id}/structure`, headers, payload: { expectedRevision: 1 } });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe('AI_NOT_CONFIGURED');
    expect((await server.inject({ url: `/api/consultations/${document.id}`, headers })).json()).toEqual(document);
  });

  it('rejects malformed medical output and provider errors without updating the dossier', async () => {
    for (const generate of [
      async () => ({ ...createEmptyMedicalReport(), patient: null, id: 'changed' }),
      async () => ({}),
      async () => { throw new Error('provider response with sensitive content'); },
    ]) {
      const server = await app({ aiService: { provider: 'test', model: 'test', structureTranscript: generate } });
      const headers = await login(server);
      const document = await create(server, headers, 'Medical dictation');
      const response = await server.inject({ method: 'POST', url: `/api/consultations/${document.id}/structure`, headers,
        payload: { expectedRevision: 1 } });
      expect(response.statusCode).toBe(502);
      expect(response.payload).not.toContain('sensitive content');
      expect((await server.inject({ url: `/api/consultations/${document.id}`, headers })).json()).toEqual(document);
    }
  });

  it('uses only the saved transcript and refuses client-supplied unsaved text', async () => {
    const server = await app({ aiService: validAI });
    const headers = await login(server);
    const document = await create(server, headers, 'Saved');
    expect((await server.inject({ method: 'POST', url: `/api/consultations/${document.id}/structure`, headers,
      payload: { expectedRevision: 1, transcript: 'Not saved' } })).statusCode).toBe(400);
    expect((await server.inject({ method: 'POST', url: `/api/consultations/${document.id}/review`, headers,
      payload: { expectedRevision: 1, source: 'proposal', proposalId: document.id, data: { ...createEmptyMedicalReport(), conclusion: { ...createEmptyMedicalReport().conclusion, synthese_clinique: 'Review' } } } })).statusCode).toBe(409);
  });

  it('requires human validation and retains an older approved report explicitly after transcript edits', async () => {
    const server = await app({ aiService: validAI });
    const headers = await login(server);
    const document = await create(server, headers, 'Saved source');
    const generated = await server.inject({ method: 'POST', url: `/api/consultations/${document.id}/structure`, headers,
      payload: { expectedRevision: 1 } });
    expect(generated.statusCode).toBe(200);
    const proposal = ConsultationSchema.parse(generated.json());
    expect(proposal.patient).toEqual(createInput.patient);
    expect(proposal.validatedReport).toBeNull();
    expect(proposal.reportProposal).toMatchObject({ sourceTranscript: 'Saved source', sourceRevision: 1 });
    const corrected = createEmptyMedicalReport();
    corrected.conclusion.synthese_clinique = 'Correction humaine';
    const reviewed = await server.inject({ method: 'POST', url: `/api/consultations/${document.id}/review`, headers,
      payload: { expectedRevision: 2, source: 'proposal', proposalId: proposal.reportProposal!.id, data: corrected } });
    expect(reviewed.statusCode).toBe(200);
    expect(reviewed.json().status).toBe('completed');
    expect(reviewed.json().validatedReport.data.conclusion.synthese_clinique).toBe('Correction humaine');
    const saved = await server.inject({ method: 'POST', url: `/api/consultations/${document.id}/transcript`, headers,
      payload: { expectedRevision: 3, transcript: 'New source' } });
    expect(saved.json().status).toBe('in_progress');
    expect(saved.json().reportProposal).toBeNull();
    expect(saved.json().validatedReport.sourceTranscript).toBe('Saved source');
    expect((await server.inject({ method: 'POST', url: `/api/consultations/${document.id}/review`, headers,
      payload: { expectedRevision: 4, source: 'proposal', proposalId: proposal.reportProposal!.id, data: corrected } })).statusCode).toBe(409);
  });

  it('discards delayed AI responses after any competing revision', async () => {
    let resolveGeneration!: (value: unknown) => void;
    let notifyStarted!: () => void;
    const started = new Promise<void>((resolve) => { notifyStarted = resolve; });
    const output = new Promise<unknown>((resolve) => { resolveGeneration = resolve; });
    const aiService: AIService = { provider: 'test', model: 'test', structureTranscript: () => { notifyStarted(); return output; } };
    const server = await app({ aiService });
    const headers = await login(server);
    const document = await create(server, headers, 'Source A');
    const generation = server.inject({ method: 'POST', url: `/api/consultations/${document.id}/structure`, headers,
      payload: { expectedRevision: 1 } });
    await started;
    const save = await server.inject({ method: 'POST', url: `/api/consultations/${document.id}/transcript`, headers,
      payload: { expectedRevision: 1, transcript: 'Source B' } });
    expect(save.statusCode).toBe(200);
    resolveGeneration(createEmptyMedicalReport());
    expect((await generation).statusCode).toBe(409);
    const latest = (await server.inject({ url: `/api/consultations/${document.id}`, headers })).json();
    expect(latest.transcript).toBe('Source B');
    expect(latest.reportProposal).toBeNull();
    expect(latest.revision).toBe(2);
  });

  it('pins validation to one proposal and archives every corrected version after reopening', async () => {
    const server = await app({ aiService: validAI });
    const headers = await login(server);
    const created = await create(server, headers, 'Identical source');
    const path = '/api/consultations/' + created.id;
    const submit = (route: string, payload: Record<string, unknown>) =>
      server.inject({ method: 'POST', url: path + route, headers, payload });
    const first = (await submit('/structure', { expectedRevision: 1 })).json().reportProposal;
    const second = (await submit('/structure', { expectedRevision: 2 })).json().reportProposal;
    expect(first.id).not.toEqual(second.id);
    const data = createEmptyMedicalReport();
    data.conclusion.synthese_clinique = 'Correction';
    const params = { source: 'proposal', expectedRevision: 3, data };
    expect((await submit('/review', params)).statusCode).toBe(400);
    const obsolete = await submit('/review', { ...params, proposalId: first.id });
    expect(obsolete.statusCode).toBe(409);
    expect(obsolete.json().error.code).toBe('STALE_PROPOSAL');
    expect((await submit('/review', { ...params, proposalId: second.id })).statusCode).toBe(200);
    const reopened = ConsultationSchema.parse((await server.inject({ url: path, headers })).json());
    expect(reopened.reportProposal).toBeNull();
    const approved = reopened.validatedReport!;
    expect(approved).toMatchObject({ version: 1, data, originalProposal: second.data, proposalId: second.id });
    expect(approved.id).not.toBe(second.id);
    expect((await submit('/review', { ...params, expectedRevision: 4, proposalId: second.id })).statusCode).toBe(409);

    data.conclusion.synthese_clinique = 'Nouvelle version';
    const amendment = { source: 'amendment', expectedRevision: 4, amendmentOf: approved.id, data };
    const amended = ConsultationSchema.parse((await submit('/review', amendment)).json());
    expect(amended.validatedReport).toMatchObject({ version: 2, data, amendmentOf: approved.id, proposalId: null });
    expect(amended.validatedReport!.id).not.toBe(approved.id);
    expect(amended.reportHistory).toEqual([approved]);
    expect((await submit('/review', { ...amendment, expectedRevision: 5 })).statusCode).toBe(409);
    await submit('/transcript', { expectedRevision: 5, transcript: 'Changed source' });
    expect((await submit('/review', { ...amendment, amendmentOf: amended.validatedReport!.id, expectedRevision: 6 })).statusCode).toBe(409);
    const manual = (await submit('/review', { source: 'manual', data, expectedRevision: 6 })).json();
    expect(manual.reportHistory).toEqual([approved, amended.validatedReport]);
    expect(manual.validatedReport.version).toBe(3);
  });

  it('shares one concurrent generation across tabs and never calls the provider on stale retry', async () => {
    const ids: string[] = [];
    const aiService: AIService = {
      ...validAI,
      async structureTranscript(_transcript, operationId) {
        ids.push(operationId!);
        await new Promise<void>((resolve) => setImmediate(resolve));
        return createEmptyMedicalReport();
      },
    };
    const server = await app({ aiService });
    const headers = await login(server);
    const created = await create(server, headers, 'Saved');
    const submit = () => server.inject({ method: 'POST', url: '/api/consultations/' + created.id + '/structure',
      headers, payload: { expectedRevision: 1 } });
    const [left, right] = await Promise.all([submit(), submit()]);
    expect(left.statusCode).toBe(200);
    expect(right.statusCode).toBe(200);
    expect(left.json().reportProposal).toEqual(right.json().reportProposal);
    expect((await submit()).statusCode).toBe(409);
    expect(ids).toEqual([expect.stringMatching(/^[a-f0-9-]{36}$/)]);
  });
});
