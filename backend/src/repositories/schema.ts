import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { ConsultationSchema, ReportProposalSchema, ValidatedReportSchema } from '@stelia/contracts';
import { snapshot } from './snapshot.js';

const LegacyProposal = ReportProposalSchema.omit({ id: true });
const LegacyConsultation = ConsultationSchema.omit({ reportHistory: true }).extend({
  reportProposal: LegacyProposal.nullable(),
  validatedReport: LegacyProposal.extend({ reviewedAt: ValidatedReportSchema.shape.reviewedAt }).nullable(),
});

/** Older versions left the uncorrected draft active after validation.
 * Never infer a source from transcript equality alone. */
function upgrade(value: unknown) {
  const prior = LegacyConsultation.parse(value);
  const draft = prior.reportProposal && { ...prior.reportProposal, id: randomUUID() };
  const reviewed = prior.validatedReport;
  const sameSource = reviewed && draft &&
    reviewed.sourceRevision === draft.sourceRevision &&
    reviewed.sourceTranscript === draft.sourceTranscript &&
    reviewed.generatedAt === draft.generatedAt &&
    reviewed.provider === draft.provider && reviewed.model === draft.model;
  return ConsultationSchema.parse({
    ...prior,
    reportProposal: prior.status === 'completed' ? null : draft,
    reportHistory: [],
    validatedReport: reviewed && {
      ...reviewed, id: randomUUID(), version: 1, amendmentOf: null,
      proposalId: sameSource ? draft.id : null,
      ...(sameSource ? { originalProposal: draft.data } : {}),
    },
  });
}

function migrateReports(db: DatabaseSync) {
  // Traverse stable primary keys to avoid keeping all clinical documents in memory.
  const next = db.prepare('SELECT id, revision, document FROM consultations WHERE id > ? ORDER BY id LIMIT 1');
  const save = db.prepare('UPDATE consultations SET document = ? WHERE id = ?');
  let id = '';
  for (;;) {
    const row = next.get(id);
    if (!row) return;
    const updated = upgrade(JSON.parse(String(row.document)));
    if (updated.id !== row.id || updated.revision !== row.revision) throw new Error('Dossier incohérent dans la base.');
    id = updated.id;
    save.run(JSON.stringify(updated), id);
  }
}

export function initializeDatabase(db: DatabaseSync, path: string) {
  const version = Number(db.prepare('PRAGMA user_version').get()?.user_version);
  if (version > 2) throw new Error('La base utilise une version de schéma plus récente que ce serveur.');
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  if (version === 2) return;

  // Snapshot includes WAL commits. Startup fails before any schema change if backup fails.
  if (version === 1 && path !== ':memory:') {
    snapshot(db, path + '.before-v2-' + randomUUID() + '.sqlite');
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    if (version === 0) {
      db.exec(`
        CREATE TABLE consultations (
          id TEXT PRIMARY KEY,
          owner_id TEXT NOT NULL,
          revision INTEGER NOT NULL CHECK (revision >= 1),
          document TEXT NOT NULL CHECK (json_valid(document))
        ) STRICT;
        CREATE TABLE sessions (
          token_hash TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          credential_version TEXT NOT NULL,
          expires_at INTEGER NOT NULL
        ) STRICT;
        CREATE INDEX sessions_expiration ON sessions(expires_at);
      `);
    } else {
      migrateReports(db);
    }
    db.exec(`
      CREATE TABLE readiness (id INTEGER PRIMARY KEY CHECK(id=1), tick INTEGER NOT NULL) STRICT;
      INSERT INTO readiness VALUES (1, 0);
      CREATE INDEX consultations_listing ON consultations(owner_id, json_extract(document, '$.updatedAt') DESC, id DESC);
      DROP INDEX IF EXISTS consultations_owner;
      PRAGMA user_version = 2;
      COMMIT;
    `);
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
