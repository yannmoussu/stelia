import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../api/app.js';
import type { Configuration } from '../config/env.js';
import { AppError } from '../api/errors.js';

const topic = z.enum(['billing','incident','account','export','speech','other']);
const ticket = z.strictObject({topic});
const metric = z.strictObject({
  event:z.enum(['start','export','first_export','correction','help','resolved','unresolved','checkout']),
  seconds:z.number().int().min(0).max(86400).optional(),
});

export function registerOperations(app:FastifyInstance, {storage,auth}:AppContext, config:Configuration) {
  const db=storage.database;
  db.exec(`
    CREATE TABLE IF NOT EXISTS support_requests (
      id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, topic TEXT NOT NULL,
      opened TEXT NOT NULL, response TEXT, closed TEXT
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS one_open_request ON support_requests(owner_id,topic) WHERE closed IS NULL;
    CREATE TABLE IF NOT EXISTS pilot_totals (
      month TEXT NOT NULL, price INTEGER NOT NULL, event TEXT NOT NULL, count INTEGER NOT NULL,
      seconds INTEGER NOT NULL, PRIMARY KEY(month,price,event)
    ) STRICT;
  `);
  app.get('/api/service',async (_req,reply)=>{
    try { storage.checkWritable(); return {available:true,metrics:config.metrics}; }
    catch { return reply.code(503).send({available:false,metrics:false}); }
  });
  // Only a category can reach the queue. No patient text or conversation history.
  app.post('/api/support',async (req,reply)=>{
    const {id:owner}=auth.expectedUser(req);
    const {topic}=ticket.parse(req.body);
    const record = db.prepare('INSERT OR IGNORE INTO support_requests(id,owner_id,topic,opened) VALUES (?,?,?,?)')
      .run(randomUUID(),owner,topic,new Date().toISOString());
    const row=db.prepare('SELECT id FROM support_requests WHERE owner_id=? AND topic=? AND closed IS NULL').get(owner,topic);
    return reply.code(record.changes ? 201 : 200).send({id:row?.id});
  });
  app.get('/api/support',async req=>{
    const {id}=auth.expectedUser(req);
    return db.prepare('SELECT id,topic,opened,response,closed FROM support_requests WHERE owner_id=? ORDER BY opened DESC LIMIT 20').all(id);
  });
  app.post('/api/metrics',async (req,reply)=>{
    auth.expectedUser(req);
    if(!config.metrics) throw new AppError(404,'NOT_FOUND','Mesure désactivée.');
    const {event,seconds}=metric.parse(req.body);
    db.prepare(`INSERT INTO pilot_totals VALUES(?,?,?,1,?)
      ON CONFLICT(month,price,event) DO UPDATE SET count=count+1,seconds=seconds+excluded.seconds`)
      .run(new Date().toISOString().slice(0,7),config.publicFeatures.priceCents,event,seconds ?? 0);
    return reply.code(204).send();
  });
}
