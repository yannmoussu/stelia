import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { createEmptyMedicalReport } from '@stelia/contracts';
import { healthRoutes } from '../src/api/routes/health.js';
import { SqliteConsultationRepository, SqliteStorage } from '../src/repositories/sqlite.js';
import { copyStorage } from '../src/repositories/snapshot.js';
import { ConsultationService } from '../src/services/consultation.service.js';
import { DisabledAIService } from '../src/services/ai.service.js';

const directories: string[] = [];
function directory() {
  const dir = mkdtempSync(join(tmpdir(), 'stelia-storage-'));
  directories.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const owner = randomUUID();
const createdAt = '2026-10-12T12:00:00.000Z';
const input = {
  patient: { nom: 'Fictif', prenom: null, date_naissance: null },
  consultationDate: '2026-10-12', consultationType: 'assessment' as const,
  transcript: 'Texte fictif', notes: '',
};
function legacyData() {
  const proposal = {
    schemaVersion: '1.0', generatedAt: createdAt, sourceRevision: 1,
    provider: 'simulation', model: 'test', data: createEmptyMedicalReport(), sourceTranscript: input.transcript,
  };
  const data = createEmptyMedicalReport();
  data.conclusion.synthese_clinique = 'Corrigé';
  return {
    ...input, id: randomUUID(), revision: 3, createdAt, updatedAt: createdAt,
    status: 'completed', reportProposal: proposal, validatedReport: { ...proposal, data, reviewedAt: createdAt },
  };
}

function legacyStorage(path: string, records: Array<ReturnType<typeof legacyData>>) {
  const db = new DatabaseSync(path);
  try {
    db.exec(`
      CREATE TABLE consultations (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, revision INTEGER, document TEXT);
      CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT, credential_version TEXT, expires_at INTEGER);
      PRAGMA user_version=1;
    `);
    for (const data of records) {
      db.prepare('INSERT INTO consultations VALUES (?,?,?,?)').run(data.id, owner, data.revision, JSON.stringify(data));
    }
  } finally { db.close(); }
}

describe('SQLite schema changes and recovery', () => {
  it('backs up v1, consumes the old draft without losing its contents and keeps stable IDs across restart', async () => {
    const folder = directory();
    const path = join(folder, 'v1.sqlite');
    const completed = legacyData();
    const newerDraft = {
      ...legacyData(), status: 'in_progress', revision: 4,
      reportProposal: { ...completed.reportProposal, sourceRevision: 3 },
    };
    legacyStorage(path, [completed, newerDraft]);
    const current = new SqliteStorage(path);
    let versionId: string;
    try {
      const repository = new SqliteConsultationRepository(current);
      const migrated = await repository.findById(owner, completed.id);
      expect(migrated).toMatchObject({
        id: completed.id, revision: 3, reportHistory: [], reportProposal: null,
        validatedReport: { version: 1, data: completed.validatedReport.data, originalProposal: completed.reportProposal.data },
      });
      versionId = migrated!.validatedReport!.id;
      expect(migrated!.validatedReport!.proposalId).toBeTruthy();
      expect(await repository.findById(randomUUID(), completed.id)).toBeNull();
      const newer = await repository.findById(owner, newerDraft.id);
      expect(newer?.reportProposal?.id).toBeTruthy();
      expect(newer?.validatedReport?.proposalId).toBeNull();
      expect(newer?.revision).toBe(4);
    } finally { current.close(); }
    const reopened = new SqliteStorage(path);
    try {
      expect((await new SqliteConsultationRepository(reopened).findById(owner, completed.id))?.validatedReport?.id).toBe(versionId);
    } finally { reopened.close(); }
    const backups = readdirSync(folder).filter((file) => file.includes('.before-v2-'));
    expect(backups).toHaveLength(1);
    const copy = new DatabaseSync(join(folder, backups[0]!), { readOnly: true });
    try {
      expect(copy.prepare('PRAGMA user_version').get()?.user_version).toBe(1);
      const row = copy.prepare('SELECT document FROM consultations WHERE id=?').get(completed.id);
      expect(JSON.parse(String(row?.document))).toEqual(completed);
    } finally { copy.close(); }
  });

  it('rolls back the complete migration when a legacy document is malformed', () => {
    const path = join(directory(), 'old.sqlite');
    const first = { ...legacyData(), id: '00000000-0000-4000-8000-000000000001' } as const;
    const last = { ...legacyData(), id: '00000000-0000-4000-8000-000000000002', status: 'invalid' } as const;
    legacyStorage(path, [first, last]);
    expect(() => new SqliteStorage(path)).toThrow();
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(1);
      expect(db.prepare('SELECT document FROM consultations WHERE id=?').get(first.id)?.document).toBe(JSON.stringify(first));
    } finally { db.close(); }
  });

  it('restores a WAL snapshot to a fresh volume, keeps versions and owners, revokes sessions and suspends old billing', async () => {
    const folder = directory();
    const path = join(folder, 'source.sqlite');
    const backup = join(folder, 'backup.sqlite');
    const dest = join(folder, 'fresh', 'restored.sqlite');
    const db = new SqliteStorage(path);
    const service = new ConsultationService(new SqliteConsultationRepository(db), new DisabledAIService());
    const otherOwner = randomUUID();
    try {
      const document = await service.create(owner, input);
      await service.create(otherOwner, input);
      const data = createEmptyMedicalReport();
      data.conclusion.synthese_clinique = 'Synthèse';
      const approved = await service.review(owner, document.id, { expectedRevision: 1, source: 'manual', data });
      const latest = await service.review(owner, document.id, {
        expectedRevision: 2, source: 'amendment', data, amendmentOf: approved.validatedReport!.id,
      });
      db.sessions.create('fake-token-hash', owner, Date.now() + 10_000, 'credential');
      db.database.exec(`
        CREATE TABLE billing_customers(status TEXT, checkout_id TEXT);
        INSERT INTO billing_customers VALUES ('active','old-checkout');
      `);
      expect(copyStorage(path, backup, 'backup')).toMatchObject({ schema: 2, owners: 2, consultations: 2, versions: 2 });
      expect(statSync(backup).mode & 0o777).toBe(0o600);
      expect(() => copyStorage(path, backup, 'backup')).toThrow();
      await service.delete(owner, document.id, latest.revision);
      expect(copyStorage(backup, dest, 'restore')).toMatchObject({ owners: 2, consultations: 2, versions: 2 });
      expect(db.sessions.find('fake-token-hash')).toBeTruthy();
      const recovered = new SqliteStorage(dest);
      try {
        expect(recovered.sessions.find('fake-token-hash')).toBeNull();
        expect(recovered.database.prepare('SELECT * FROM billing_customers').get()).toEqual({ status: 'inactive', checkout_id: null });
        const repo = new SqliteConsultationRepository(recovered);
        expect(await repo.findById(owner, document.id)).toEqual(latest);
        expect(await repo.findById(otherOwner, document.id)).toBeNull();
        expect(await repo.summaries(otherOwner)).toHaveLength(1);
      } finally { recovered.close(); }
    } finally { db.close(); }
  });

  it('reports an unavailable writable store separately from liveness without disclosing error details', async () => {
    const db = new SqliteStorage(':memory:');
    const app = Fastify();
    try {
      await app.register(healthRoutes, { checkStorage: () => db.checkWritable() });
      expect((await app.inject('/readyz')).statusCode).toBe(200);
      db.database.exec('PRAGMA query_only=ON');
      const response = await app.inject('/readyz');
      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({ status: 'unavailable' });
      expect((await app.inject('/health')).statusCode).toBe(200);
    } finally {
      await app.close();
      db.close();
    }
  });
});
