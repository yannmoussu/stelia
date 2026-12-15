import { describe, expect, it } from 'vitest';
import { readConfig } from '../src/config/env.js';
import { createPasswordHash } from '../src/auth/auth.service.js';

describe('Explicit secure provisioning', () => {
  it('has no default credentials and rejects invalid hashes or duplicate accounts', async () => {
    expect(() => readConfig({})).toThrow();
    expect(() => readConfig({ STELIA_USERNAME: 'alice', STELIA_PASSWORD_HASH: 'plaintext' })).toThrow();
    const hash = await createPasswordHash('long-test-password');
    const users = [{ id: '11111111-1111-4111-8111-111111111111', username: 'alice', passwordHash: hash }, { id: '11111111-1111-4111-8111-111111111111', username: 'bob', passwordHash: hash }];
    expect(() => readConfig({ STELIA_USERS_JSON: JSON.stringify(users) })).toThrow();
  });
  it('uses stable owner identity and explicit safe defaults across restart', async () => {
    const env = { STELIA_USERNAME: 'alice', STELIA_PASSWORD_HASH: await createPasswordHash('long-test-password') };
    const first = readConfig(env);
    const second = readConfig(env);
    expect(first.users[0]!.id).toBe(second.users[0]!.id);
    expect(first.host).toBe('127.0.0.1');
    expect(first.databasePath).toBe('./data/stelia.sqlite');
    expect(first.aiEndpoint).toBeUndefined();
    expect(readConfig({ ...env, NODE_ENV: 'production' }).secureCookies).toBe(true);
  });
});

describe('Activation explicite des services', () => {
  it('only opens a blank development instance on loopback', () => {
    expect(readConfig({},true)).toMatchObject({ registrationOpen:true, pilotMode:true, publicFeatures:{ai:false,speech:false,serverSpeech:false} });
    expect(() => readConfig({HOST:'0.0.0.0'},true)).toThrow(/Compte absent/);
    expect(() => readConfig({NODE_ENV:'production'},true)).toThrow(/Compte absent/);
  });
  it('respects closed registration with existing accounts and rejects missing approved providers', () => {
    expect(readConfig({STELIA_EXISTING_ACCOUNTS:'true'}, true).registrationOpen).toBe(false);
    expect(() => readConfig({AI_APPROVED:'true'}, true)).toThrow(/IA incomplète/);
    expect(() => readConfig({STT_APPROVED:'true'}, true)).toThrow(/Transcription incomplète/);
    expect(() => readConfig({STT_APPROVED:'yes'}, true)).toThrow(/STT_APPROVED/);
  });
  it('requires explicit approval even when keys exist', () => {
    const service = { AI_ENDPOINT:'https://example.org/ai', AI_MODEL:'example', AI_API_KEY:'fake',
      STT_ENDPOINT:'https://example.org/stt', STT_MODEL:'example', STT_API_KEY:'fake' };
    expect(readConfig(service,true).publicFeatures).toMatchObject({ai:false,serverSpeech:false});
    expect(readConfig({...service,AI_APPROVED:'true',STT_APPROVED:'true'},true).publicFeatures).toMatchObject({ai:true,serverSpeech:true});
    expect(() => readConfig({...service,STELIA_REGISTRATION:'true',NODE_ENV:'production',STELIA_BROWSER_SPEECH:'true'})).toThrow(/navigateur/);
  });
  it('gives actionable diagnostics without including values', async () => {
    const {startupMessage} = await import('../src/config/env.js');
    expect(startupMessage(Object.assign(new Error('sensitive'),{code:'EADDRINUSE'}))).toMatch(/PORT/);
    expect(startupMessage(Object.assign(new Error('sensitive'),{code:'ERR_SQLITE_ERROR'}))).toMatch(/SQLITE_PATH/);
    expect(startupMessage(new Error('sensitive'))).not.toContain('sensitive');
    expect(() => readConfig({AI_API_KEY:'sensitive'},true)).toThrow(/IA incomplète/);
  });
});
