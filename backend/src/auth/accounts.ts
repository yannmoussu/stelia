import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { AppError } from '../api/errors.js';
import type { UserAccount } from './auth.service.js';
import { hashPassword } from './password.js';

const digest = (code: string) => createHash('sha256').update(code).digest('hex');

/** Provisioned UUIDs stay authoritative. Closing registration never disables existing accounts. */
export class Accounts {
  constructor(private readonly db: DatabaseSync, private readonly provisioned: readonly UserAccount[]) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        recovery_hash TEXT NOT NULL
      ) STRICT;
    `);
    for (const user of provisioned) {
      if (db.prepare('SELECT 1 FROM accounts WHERE id=? OR username=?').get(user.id, user.username)) {
        throw new Error('Un compte provisionné correspond à un compte personnel existant.');
      }
    }
  }

  getByName(username: string) {
    return this.lookup('username', username);
  }
  getById(id: string) {
    return this.lookup('id', id);
  }
  private lookup(field: 'username' | 'id', value: string): UserAccount | undefined {
    const row = this.db.prepare(`SELECT id, username, password_hash FROM accounts WHERE ${field}=?`).get(value);
    return row && { id: String(row.id), username: String(row.username), passwordHash: String(row.password_hash) };
  }

  async register(username: string, password: string) {
    const user = { id: randomUUID(), username, passwordHash: await hashPassword(password) };
    const recoveryCode = randomBytes(32).toString('base64url');
    if (this.provisioned.some((entry) => entry.username === username || entry.id === user.id)
      || this.db.prepare('INSERT OR IGNORE INTO accounts VALUES (?, ?, ?, ?)').run(
        user.id, username, user.passwordHash, digest(recoveryCode),
      ).changes !== 1) {
      throw new AppError(409, 'USERNAME_UNAVAILABLE', 'Cet identifiant est indisponible.');
    }
    return { user, recoveryCode };
  }

  async recover(username: string, previousCode: string, password: string) {
    const passwordHash = await hashPassword(password);
    const recoveryCode = randomBytes(32).toString('base64url');
    // The conditional update consumes one high-entropy code exactly once, even with concurrent requests.
    const row = this.db.prepare(`
      UPDATE accounts SET password_hash=?, recovery_hash=?
      WHERE username=? AND recovery_hash=? RETURNING id
    `).get(passwordHash, digest(recoveryCode), username, digest(previousCode));
    if (!row) throw new AppError(401, 'INVALID_RECOVERY', 'Identifiant ou code de récupération incorrect.');
    // Existing sessions are tied to the old credential fingerprint and immediately cease to authenticate.
    return { user: { id: String(row.id), username, passwordHash }, recoveryCode };
  }
}
