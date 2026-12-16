import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../backend/dist/api/app.js';
import { frontendRoutes } from '../backend/dist/api/frontend.js';
import { hashPassword } from '../backend/dist/auth/password.js';
import { readRailwayPilot } from '../backend/dist/config/railway.js';

// Run after the full workspace build. No port binding, public host, account or local database needed.
const password = randomBytes(24).toString('hex');
const config = readRailwayPilot({
  RAILWAY_PUBLIC_DOMAIN: 'test.up.railway.app', RAILWAY_VOLUME_NAME: 'test',
  RAILWAY_VOLUME_MOUNT_PATH: '/data', STELIA_PASSWORD_HASH: await hashPassword(password),
}, () => true);
const start = (databasePath = ':memory:') => createApp({
  ...config, databasePath, allowedOrigins: config.origins,
  registerExtras: async app => { await app.register(frontendRoutes); },
});

test('one origin serves the built website, direct mobile links and distinct JSON endpoints', async t => {
  const app = await start();
  t.after(() => app.close());
  for (const url of ['/', '/dicter', '/aide', '/login', '/app', '/account?checkout=ok', '/consultation/new',
    '/consultation/11111111-1111-4111-8111-111111111111']) {
    const page = await app.inject(url);
    assert.equal(page.statusCode, 200, url);
    assert.match(page.headers['content-type'], /^text\/html/);
    assert.match(page.headers['content-security-policy'], /frame-ancestors 'none'/);
    assert.equal(page.headers['cache-control'], 'no-store');
    assert.match(page.body, /<div id="root">/);
  }
  const assets = (await app.inject('/')).body.match(/\/assets\/[\w.-]+/g);
  assert.ok(assets?.some(path => path.endsWith('.js')));
  for (const url of assets) {
    const response = await app.inject(url);
    assert.equal(response.statusCode, 200, url);
    assert.match(response.headers['cache-control'], /immutable/);
    if (url.endsWith('.css')) assert.doesNotMatch(response.body, /data:font/);
  }
  assert.equal((await app.inject('/stelia.webmanifest')).json().start_url, '/app');
  assert.equal((await app.inject('/readyz')).json().status, 'ready');
  assert.equal((await app.inject('/api/consultations')).statusCode, 401);
  for (const url of ['/.env', '/package.json', '/data/stelia.sqlite', '/assets/missing.js', '/api/unknown']) {
    const response = await app.inject(url);
    assert.equal(response.statusCode, 404, url);
    assert.equal(response.json().error.code, 'NOT_FOUND');
  }
});

test('closed pilot preserves only authenticated access and a saved draft after restarting', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'stelia-hosted-'));
  const path = join(directory, 'test.sqlite');
  let app = await start(path);
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const post = (url, payload, headers = {}) => app.inject({ method: 'POST', url, payload, headers });
  const credentials = { username: 'demo', password };
  const origin = config.origins[0];
  assert.equal((await post('/api/auth/register', credentials, { origin })).statusCode, 403);
  assert.equal((await post('/api/auth/login', credentials, { origin: 'https://other.invalid' })).statusCode, 403);
  const login = await post('/api/auth/login', credentials, { origin });
  assert.equal(login.statusCode, 200);
  const cookie = login.headers['set-cookie'];
  for (const flag of ['Secure', 'HttpOnly', 'SameSite=Strict']) assert.ok(cookie.includes(flag));
  const headers = { origin, cookie: cookie.split(';')[0], 'x-stelia-user': login.json().user.id };
  const draft = await post('/api/consultations', {
    patient: { nom: 'Fictif', prenom: '', date_naissance: '1990-01-02' }, consultationDate: '2026-03-01',
    consultationType: 'assessment', notes: '', transcript: 'Essai de reprise.',
  }, headers);
  assert.equal(draft.statusCode, 201, draft.body);
  const url = '/api/consultations/' + draft.json().id;
  await app.close();
  app = await start(path);
  assert.equal((await app.inject(url)).statusCode, 401);
  const saved = await app.inject({ url, headers });
  assert.equal(saved.headers['cache-control'], 'no-store');
  assert.equal(saved.json().transcript, 'Essai de reprise.');
});
