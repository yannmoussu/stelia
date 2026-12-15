import { randomUUID } from 'node:crypto';
import { ConsultationSchema } from '@stelia/contracts';
import { SqliteConsultationRepository, SqliteStorage } from '../repositories/sqlite.js';

const owner = randomUUID();
const samples = 20;
const read = async (label: string, count: number, load: () => Promise<unknown[]>) => {
  const ms: number[] = [];
  const heap: number[] = [];
  let rows = 0;
  await load();
  for (let n = 0; n < samples; n++) {
    const initialBytes = process.memoryUsage().heapUsed;
    const start = performance.now();
    const result = await load();
    ms.push(performance.now() - start);
    heap.push((process.memoryUsage().heapUsed - initialBytes) / 1024 / 1024);
    rows = result.length;
  }
  const p95 = (values: number[]) => Number(values.sort((a, b) => a - b)[Math.ceil(samples * 0.95) - 1]!.toFixed(3));
  return {
    count, strategy: label, rows, p95Ms: p95(ms),
    // Observed JS heap deltas include garbage collection and exclude native SQLite buffers.
    p95HeapDeltaMiB: p95(heap),
  };
};

// This benchmark intentionally never opens the configured application database.
const store = new SqliteStorage(':memory:');
const repository = new SqliteConsultationRepository(store);
try {
  const rows = [];
  let inserted = 0;
  const previousList = async () => store.database.prepare('SELECT document FROM consultations WHERE owner_id=?')
    .all(owner).map(({ document }) => ConsultationSchema.parse(JSON.parse(String(document))))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map(({ id, patient, consultationDate, consultationType, status, revision, updatedAt }) =>
      ({ id, patient, consultationDate, consultationType, status, revision, updatedAt }));
  for (const count of [100, 1000]) {
    while (inserted < count) {
      const now = new Date(Date.UTC(2026, 0, 1, 0, 0, inserted++)).toISOString();
      await repository.create(owner, {
        id: randomUUID(), revision: 1, createdAt: now, updatedAt: now, consultationDate: now.slice(0, 10),
        patient: { nom: 'Fictif', prenom: null, date_naissance: null },
        consultationType: 'assessment', status: 'in_progress', notes: '', transcript: 'x'.repeat(5000),
        reportHistory: [], validatedReport: null, reportProposal: null,
      });
    }
    rows.push(await read('legacy full documents', count, previousList));
    rows.push(await read('all summaries', count, () => repository.summaries(owner)));
    rows.push(await read('first page + lookahead', count, () => repository.summaries(owner, 31)));
  }
  console.table(rows);
} finally { store.close(); }
