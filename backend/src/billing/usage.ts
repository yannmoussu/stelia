import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { AppError } from '../api/errors.js';

export interface Reservation {
  readonly id: string;
  complete(): void;
  fail(): void;
  release(): void;
}

export interface GenerationBudget {
  reserve(ownerId: string, consultationId: string, revision: number): Reservation;
}

export interface Allowance {
  active: boolean;
  start: number;
  end: number;
}

export const calendarMonth = (now: number) => {
  const date = new Date(now);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  return { start: Date.UTC(year, month, 1), end: Date.UTC(year, month + 1, 1) };
};

/** This journal contains no patient IDs, notes, audio or transcripts. */
export class UsageLedger implements GenerationBudget {
  constructor(
    private readonly db: DatabaseSync,
    private readonly allowance: (ownerId: string, now: number) => Allowance,
    private readonly limits: { generations: number; minutes: number },
    private readonly now: () => number = Date.now,
  ) {
    for (const limit of [limits.generations, limits.minutes]) {
      if (!Number.isSafeInteger(limit) || limit < 0) throw new Error('Quota invalide.');
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS api_usage (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        operation_hash TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('generation','audio')),
        units INTEGER NOT NULL CHECK(units > 0),
        state TEXT NOT NULL CHECK(state IN ('pending','completed','uncertain','billed','void')),
        created_at INTEGER NOT NULL
      ) STRICT;
      CREATE UNIQUE INDEX IF NOT EXISTS unique_usage ON api_usage(operation_hash) WHERE state <> 'void';
      CREATE INDEX IF NOT EXISTS usage_month ON api_usage(owner_id,created_at);
    `);
  }

  summary(ownerId: string, at = this.now()) {
    const { start, end, active } = this.allowance(ownerId, at);
    const row = this.db.prepare(`
      SELECT SUM(CASE WHEN kind='generation' THEN units ELSE 0 END) AS generations,
             SUM(CASE WHEN kind='audio' THEN units ELSE 0 END) AS seconds
      FROM api_usage WHERE owner_id=? AND created_at>=? AND created_at<? AND state <> 'void'
    `).get(ownerId, start, end);
    const generations = { used: Number(row?.generations ?? 0), limit: this.limits.generations };
    const seconds = Number(row?.seconds ?? 0);
    return {
      active, generations, seconds,
      minutes: { used: Math.ceil(seconds / 60), limit: this.limits.minutes },
      resetsAt: new Date(end).toISOString(),
    };
  }

  reserve(ownerId: string, consultationId: string, revision: number) {
    return this.hold(ownerId, 'generation', consultationId + ':' + revision, 1);
  }

  reserveMinutes(ownerId: string, operationId: string, seconds: number) {
    if (!Number.isFinite(seconds) || seconds <= 0 || !operationId) throw new AppError(400, 'INVALID_DURATION', 'Durée de dictée invalide.');
    return this.hold(ownerId, 'audio', operationId, Math.ceil(seconds));
  }

  private hold(ownerId: string, kind: 'generation' | 'audio', operation: string, units: number): Reservation {
    const hash = createHash('sha256').update(JSON.stringify([ownerId, kind, operation])).digest('hex');
    const id = randomUUID();
    // A competing process cannot slip an additional reservation between the sum and the insert.
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const now = this.now();
      const { active, generations, seconds, minutes } = this.summary(ownerId, now);
      if (!active) throw new AppError(402, 'SUBSCRIPTION_REQUIRED', 'Un abonnement actif est nécessaire pour utiliser ce service.');
      const previous = this.db.prepare("SELECT state FROM api_usage WHERE operation_hash=? AND state <> 'void'").get(hash);
      if (previous) throw new AppError(409, 'OPERATION_ALREADY_RESERVED', 'Cette demande a déjà été transmise. Vérifiez son résultat avant de réessayer.');
      const exhausted = kind === 'generation' ? generations.used >= generations.limit : seconds + units > minutes.limit * 60;
      if (exhausted) throw new AppError(429, 'QUOTA_EXCEEDED', 'Le quota mensuel est insuffisant. La saisie et la relecture restent disponibles.');
      this.db.prepare("INSERT INTO api_usage VALUES (?, ?, ?, ?, ?, 'pending', ?)").run(id, ownerId, hash, kind, units, now);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    const settle = (state: 'completed' | 'uncertain' | 'void') => {
      this.db.prepare("UPDATE api_usage SET state=? WHERE id=? AND state='pending'").run(state, id);
    };
    return {
      id, complete: () => settle('completed'), fail: () => settle('uncertain'), release: () => settle('void'),
    };
  }
}

/** Operator-only. Never retry a timed-out charge blindly, even after a restart. */
export function reconcileUsage(db: DatabaseSync, id: string, outcome: 'billed' | 'void', now = Date.now()) {
  const update = db.prepare(`
    UPDATE api_usage SET state=? WHERE id=? AND (state='uncertain' OR (state='pending' AND created_at<?))
  `).run(outcome, id, now - 10 * 60_000);
  if (!update.changes) throw new Error('Opération introuvable, encore en cours ou déjà rapprochée.');
}
