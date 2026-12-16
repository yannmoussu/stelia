import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ConsultationSchema, ConsultationSummarySchema, type Consultation } from '@stelia/contracts';
import type { SessionStore } from '../auth/auth.service.js';
import { initializeDatabase } from './schema.js';
import type { ConsultationRepository, DeleteResult, ListPosition, MutationResult } from './consultation.repository.js';

export class SqliteStorage {
  readonly database: DatabaseSync;
  readonly sessions: SessionStore;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true, mode: 0o700 });
    const existed = path === ':memory:' || existsSync(path);
    this.database = new DatabaseSync(path, { timeout: 5_000 });
    if (!existed) chmodSync(path, 0o600);
    try {
      initializeDatabase(this.database, path);
    } catch (error) {
      this.database.close();
      throw error;
    }
    this.sessions = {
      create: (tokenHash, userId, expiresAt, credentialVersion) => {
        this.database.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
        this.database.prepare('INSERT INTO sessions (token_hash, user_id, credential_version, expires_at) VALUES (?, ?, ?, ?)').run(tokenHash, userId, credentialVersion, expiresAt);
      },
      find: (tokenHash) => {
        const row = this.database.prepare('SELECT user_id, credential_version, expires_at FROM sessions WHERE token_hash = ?').get(tokenHash);
        return row ? { userId: String(row.user_id), credentialVersion: String(row.credential_version), expiresAt: Number(row.expires_at) } : null;
      },
      delete: (tokenHash) => { this.database.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash); },
    };
  }
  checkWritable(): void {
    // Exercise a real commit to detect read-only or full volumes after startup.
    const update = this.database.prepare('UPDATE readiness SET tick=1-tick WHERE id=1').run();
    if (update.changes !== 1) throw new Error('Storage write probe failed');
  }

  close(): void { this.database.close(); }
}

export class SqliteConsultationRepository implements ConsultationRepository {
  constructor(private readonly storage: SqliteStorage) {
    // Update the owner's list counter in the same transaction as the document.
    // It also catches deletions and simultaneous edits with the same timestamp.
    const db = storage.database;
    db.exec(`CREATE TABLE IF NOT EXISTS consultation_changes (
      owner_id TEXT PRIMARY KEY, revision INTEGER NOT NULL
    ) STRICT;`);
    for (const action of ['INSERT', 'UPDATE', 'DELETE']) {
      const row = action === 'DELETE' ? 'OLD' : 'NEW';
      db.exec(`CREATE TRIGGER IF NOT EXISTS consultation_changes_${action}
        AFTER ${action} ON consultations BEGIN
          INSERT INTO consultation_changes(owner_id,revision) VALUES (${row}.owner_id,1)
          ON CONFLICT(owner_id) DO UPDATE SET revision=revision+1;
        END;`);
    }
  }

  revision(ownerId: string, id: string) {
    const row = this.storage.database.prepare('SELECT revision FROM consultations WHERE owner_id=? AND id=?').get(ownerId,id);
    return row ? Number(row.revision) : null;
  }

  listRevision(ownerId: string) {
    const row = this.storage.database.prepare('SELECT revision FROM consultation_changes WHERE owner_id=?').get(ownerId);
    return Number(row?.revision ?? 0);
  }

  async create(ownerId: string, consultation: Consultation): Promise<Consultation> {
    const document = ConsultationSchema.parse(consultation);
    this.storage.database.prepare('INSERT INTO consultations (id, owner_id, revision, document) VALUES (?, ?, ?, ?)')
      .run(document.id, ownerId, document.revision, JSON.stringify(document));
    return document;
  }
  async findById(ownerId: string, id: string): Promise<Consultation | null> {
    const row = this.storage.database.prepare('SELECT document FROM consultations WHERE id = ? AND owner_id = ?').get(id, ownerId);
    return row ? ConsultationSchema.parse(JSON.parse(String(row.document))) : null;
  }
  async summaries(ownerId: string, limit = -1, before?: ListPosition) {
    // Keyset pagination, including a UUID tie-breaker for same-millisecond writes.
    const page = before ? "AND (json_extract(document, '$.updatedAt'), id) < (?, ?)" : '';
    const query = this.storage.database.prepare(`
      SELECT id, revision, json_extract(document, '$.patient') AS patient,
        json_extract(document, '$.consultationDate') AS consultationDate,
        json_extract(document, '$.consultationType') AS consultationType,
        json_extract(document, '$.status') AS status,
        json_extract(document, '$.updatedAt') AS updatedAt
      FROM consultations WHERE owner_id = ? ${page}
      ORDER BY json_extract(document, '$.updatedAt') DESC, id DESC LIMIT ?
    `);
    const args = before ? [ownerId, before.updatedAt, before.id, limit] : [ownerId, limit];
    return query.all(...args).map((row) =>
      ConsultationSummarySchema.parse({ ...row, patient: JSON.parse(String(row.patient)) }));
  }
  async replace(ownerId: string, id: string, expectedRevision: number, consultation: Consultation): Promise<MutationResult> {
    const document = ConsultationSchema.parse(consultation);
    if (document.id !== id || document.revision !== expectedRevision + 1) throw new Error('Invalid repository replacement');
    const result = this.storage.database.prepare('UPDATE consultations SET revision = ?, document = ? WHERE id = ? AND owner_id = ? AND revision = ?')
      .run(document.revision, JSON.stringify(document), id, ownerId, expectedRevision);
    if (result.changes === 1) return { kind: 'updated', consultation: document };
    return await this.findById(ownerId, id) ? { kind: 'conflict' } : { kind: 'missing' };
  }
  async delete(ownerId: string, id: string, expectedRevision: number): Promise<DeleteResult> {
    const result = this.storage.database.prepare('DELETE FROM consultations WHERE id = ? AND owner_id = ? AND revision = ?').run(id, ownerId, expectedRevision);
    if (result.changes === 1) return 'deleted';
    return await this.findById(ownerId, id) ? 'conflict' : 'missing';
  }
}
