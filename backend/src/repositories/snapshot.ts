import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ConsultationSchema } from '@stelia/contracts';

function checkCopy(copy: DatabaseSync) {
  const version = Number(copy.prepare('PRAGMA user_version').get()?.user_version);
  if (![1, 2].includes(version) || copy.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') {
    throw new Error('Format de sauvegarde invalide.');
  }
  copy.prepare('SELECT token_hash FROM sessions LIMIT 0').get();
  const owners = new Set<string>();
  let consultations = 0;
  let versions = 0;
  for (const row of copy.prepare('SELECT id, owner_id, revision, document FROM consultations').iterate()) {
    const raw = JSON.parse(String(row.document));
    const document = version === 2 ? ConsultationSchema.parse(raw) : raw;
    if (!row.owner_id || document.id !== row.id || document.revision !== row.revision) {
      throw new Error('Dossier incohérent dans la sauvegarde.');
    }
    owners.add(String(row.owner_id));
    consultations++;
    versions += (document.reportHistory?.length ?? 0) + (document.validatedReport ? 1 : 0);
  }
  return { schema: version, consultations, owners: owners.size, versions };
}

/** Copy a consistent SQLite snapshot, including committed WAL pages and all ancillary tables.
 * Publish it only after verification, with no overwrite even on concurrent invocation. */
export function snapshot(db: DatabaseSync, path: string, restore = false) {
  const target = resolve(path);
  if (['', '-wal', '-shm', '-journal'].some((suffix) => existsSync(target + suffix))) {
    throw new Error('La destination existe déjà.');
  }
  const parent = dirname(target);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const dir = mkdtempSync(join(parent, '.stelia-copy-'));
  const temp = join(dir, 'copy.sqlite');
  try {
    db.prepare('VACUUM INTO ?').run(temp);
    chmodSync(temp, 0o600);
    const copy = new DatabaseSync(temp);
    try {
      if (restore) {
        copy.exec('DELETE FROM sessions');
        // Entitlements can change while a backup is offline. Reconcile before resuming billing.
        if (copy.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='billing_customers'").get()) {
          copy.exec("UPDATE billing_customers SET status='inactive', checkout_id=NULL");
        }
      }
      const result = checkCopy(copy);
      // The published file must not depend on sidecar files in the temporary directory.
      copy.exec('PRAGMA journal_mode = DELETE');
      copy.close();
      linkSync(temp, target);
      return result;
    } finally {
      if (copy.isOpen) copy.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function copyStorage(source: string, destination: string, operation: 'backup' | 'restore') {
  const start = performance.now();
  const db = new DatabaseSync(source, { readOnly: true, timeout: 5_000 });
  try {
    const result = snapshot(db, destination, operation === 'restore');
    return { operation, ...result, elapsedMs: Math.round(performance.now() - start) };
  } finally {
    db.close();
  }
}
