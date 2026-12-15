import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { readConfig } from '../config/env.js';
import { StripeSubscriptions } from './stripe.js';
import { reconcileUsage } from './usage.js';

async function main() {
  const args = process.argv.slice(2);
  const config = readConfig(process.env, process.env.NODE_ENV !== 'production');
  if (!existsSync(config.databasePath)) throw new Error('Base indisponible.');
  const db = new DatabaseSync(config.databasePath, { timeout: 5000 });
  try {
    if (args.length) {
      const [, id, result] = z.tuple([z.literal('usage'), z.uuid(), z.enum(['billed', 'void'])]).parse(args);
      reconcileUsage(db, id, result);
      console.log('Consommation rapprochée. Aucun paiement déclenché.');
      return;
    }
    const outstanding = db.prepare(`
      SELECT id,kind,units,state,created_at FROM api_usage
      WHERE state='uncertain' OR (state='pending' AND created_at<?) ORDER BY created_at
    `).all(Date.now() - 10 * 60_000);
    console.log(JSON.stringify({ outstanding }));
    if (config.stripe) {
      const subscriptions = new StripeSubscriptions(db, config.stripe, config.publicFeatures.priceCents);
      console.log(JSON.stringify({ synchronized: await subscriptions.reconcileAll() }));
    }
  } finally {
    db.close();
  }
}

main().catch(() => {
  console.error('Rapprochement impossible. Vérifiez la configuration ou utilisez « usage UUID billed|void » pour une opération incertaine.');
  process.exitCode = 1;
});
