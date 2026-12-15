import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { createApp, type AppOptions } from '../src/api/app.js';
import { createPasswordHash } from '../src/auth/auth.service.js';

const apps: FastifyInstance[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function start(options: AppOptions = {}) {
  const app = await createApp({ databasePath: ':memory:', registrationOpen: true, ...options });
  apps.push(app);
  return app;
}
const credentials = { username: 'test-account', password: 'testing-password' };
const register = (app: FastifyInstance) => app.inject({ method: 'POST', url: '/api/auth/register', payload: credentials });
const cookie = (response: { headers: Record<string, unknown> }) => String(response.headers['set-cookie']).split(';')[0]!;

describe('Account lifecycle', () => {
  it('keeps secrets off the public capabilities response and enforces registration policy', async () => {
    const users = [{ id: randomUUID(), username: credentials.username, passwordHash: await createPasswordHash(credentials.password) }];
    const closed = await start({ users, registrationOpen: false });
    expect((await register(closed)).statusCode).toBe(403);
    const open = await start({ users, monthlyGenerations: 85, monthlyMinutes: 420 });
    expect((await register(open)).statusCode).toBe(409);
    expect((await open.inject('/api/capabilities')).json()).toEqual({
      registration: true, billing: false, pilot: false, ai: false, speech: false, serverSpeech: false, priceCents: 1990,
      monthlyGenerations: 85, monthlyMinutes: 420,
    });
    const short = await open.inject({ method: 'POST', url: '/api/auth/register', payload: { username: 'a', password: 'short' } });
    expect(short.statusCode).toBe(400);
  });

  it('lets a practitioner recover once after restart without losing ownership or retaining old sessions', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stelia-accounts-'));
    dirs.push(dir);
    const databasePath = join(dir, 'accounts.sqlite');
    const first = await start({ databasePath });
    const signup = await register(first);
    expect(signup.statusCode).toBe(201);
    expect(signup.headers['cache-control']).toBe('no-store');
    expect(signup.headers['set-cookie']).toContain('HttpOnly');
    const { user, recoveryCode } = signup.json();
    expect(user).toEqual({ id: expect.any(String), username: credentials.username });
    expect(recoveryCode).toHaveLength(43);
    expect((await register(first)).statusCode).toBe(409);
    const headers = { cookie: cookie(signup), 'x-stelia-user': user.id };
    const created = await first.inject({ method: 'POST', url:'/api/consultations', headers, payload: {
      patient: { nom: 'Fictif', prenom: null, date_naissance: null },
      consultationDate: '2026-10-12', consultationType: 'assessment',
    } });
    expect(created.statusCode).toBe(201);
    await first.close();
    const app = await start({ databasePath, registrationOpen: false });
    expect((await app.inject({ url: '/api/auth/session', headers })).json()).toEqual({ user });
    const payload = { username: user.username, password: 'new-test-password', recoveryCode };
    const recover = () => app.inject({ method:'POST', url:'/api/auth/recover', payload });
    const responses = await Promise.all([recover(), recover()]);
    expect(responses.map((response) => response.statusCode).sort()).toEqual([200,401]);
    const success = responses.find((response) => response.statusCode === 200)!;
    expect(success.json().recoveryCode).not.toEqual(recoveryCode);
    expect(success.json().user).toEqual(user);
    expect((await app.inject({ url: '/api/auth/session', headers })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/consultations/' + created.json().id, headers: { cookie: cookie(success) } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: credentials })).statusCode).toBe(401);
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { ...credentials, password: payload.password } });
    expect(login.json()).toEqual({ user });
  });

  it('does not terminate or manage the account that replaced a stale tab session', async () => {
    const server = await start();
    const signup = await register(server);
    const headers = { cookie: cookie(signup), 'x-stelia-user': randomUUID() };
    for (const url of ['/api/auth/logout', '/api/billing/checkout', '/api/billing/portal']) {
      const result = await server.inject({ method: 'POST', url, headers });
      expect(result.statusCode).toBe(409);
      expect(result.json().error.code).toBe('ACCOUNT_CHANGED');
    }
    expect((await server.inject({ url: '/api/billing', headers })).statusCode).toBe(409);
    expect((await server.inject({ url: '/api/auth/session', headers: { cookie: cookie(signup) } })).statusCode).toBe(200);
  });
});
