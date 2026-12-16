import { beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/auth/password.js';
import { readConfig } from '../src/config/env.js';
import { readRailwayPilot } from '../src/config/railway.js';

const env = {
  RAILWAY_PUBLIC_DOMAIN: 'essais-stelia.up.railway.app',
  RAILWAY_VOLUME_NAME: 'stelia-volume',
  RAILWAY_VOLUME_MOUNT_PATH: '/data',
  STELIA_PASSWORD_HASH: '',
};
beforeAll(async () => { env.STELIA_PASSWORD_HASH = await hashPassword('private-test-only'); });
const mounted = (path: string) => path === '/data';

describe('Railway private pilot', () => {
  it('requires a mounted volume, a trusted domain and a provisioned account', () => {
    expect(() => readRailwayPilot(env, () => false)).toThrow(/volume/);
    for (const change of [
      { RAILWAY_VOLUME_NAME: '' }, { RAILWAY_VOLUME_MOUNT_PATH: '/app' }, { STELIA_PASSWORD_HASH: '' },
      { RAILWAY_PUBLIC_DOMAIN: '' }, { RAILWAY_PUBLIC_DOMAIN: 'test.invalid@abc.up.railway.app' },
      { RAILWAY_PUBLIC_DOMAIN: 'test.up.railway.app,https://fake.up.railway.app' },
      { RAILWAY_PUBLIC_DOMAIN: 'test.up.railway.app.invalid' },
    ]) expect(() => readRailwayPilot({ ...env, ...change }, mounted)).toThrow();
  });

  it('isolates pilot storage, authentication and entitlements from unrelated environment values', () => {
    const config = readRailwayPilot({
      ...env, PORT: '4567', HOST: 'localhost', SQLITE_PATH: ':memory:',
      STELIA_REGISTRATION: 'true', STELIA_USERS_JSON: 'invalid', STELIA_SECURE_COOKIES: 'false',
      GEMINI_API_KEY: 'synthetic-key-for-tests-only', AI_APPROVED: 'true', STT_APPROVED: 'true', STRIPE_ALLOW_LIVE: 'true', STELIA_METRICS: 'true',
      CORS_ORIGIN: 'https://other.invalid',
    }, mounted);
    expect(config).toMatchObject({
      users: [{ username: 'demo' }], host: '0.0.0.0', port: 4567, databasePath: '/data/stelia.sqlite',
      origins: ['https://' + env.RAILWAY_PUBLIC_DOMAIN], secureCookies: true, pilotMode: true,
      metrics: false, stripe: undefined, registrationOpen: false,
      publicFeatures: { speech: false, ai: false, serverSpeech: false },
    });
    expect(readRailwayPilot({ ...env, STELIA_BROWSER_SPEECH: 'true' }, mounted).publicFeatures.speech).toBe(true);
  });

  it('does not extend browser speech to ordinary internet deployments', () => {
    const options = {
      NODE_ENV: 'production', STELIA_USERNAME: 'example', STELIA_PASSWORD_HASH: env.STELIA_PASSWORD_HASH,
      STELIA_BROWSER_SPEECH: 'true', STELIA_PILOT: 'true', CORS_ORIGIN: 'https://test.invalid',
    };
    for (const change of [
      { STELIA_PILOT: 'false' }, { CORS_ORIGIN: '' }, { CORS_ORIGIN: 'https://one.invalid,https://two.invalid' },
      { STELIA_REGISTRATION: 'true' }, { NODE_ENV: 'development', HOST: '0.0.0.0' },
    ]) expect(() => readConfig({ ...options, ...change })).toThrow();
  });
});
