import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { z } from 'zod';

const path=process.env.SQLITE_PATH || './data/stelia.sqlite';
const [action,id,...words]=process.argv.slice(2);
if (!existsSync(path)) throw new Error('Base indisponible.');
const db=new DatabaseSync(path,{readOnly:action !== 'reply'});
try {
  if(action==='inbox') {
    console.table(db.prepare('SELECT id,topic,opened FROM support_requests WHERE closed IS NULL ORDER BY opened').all());
  } else if(action==='reply') {
    const response=z.string().trim().min(1).max(1000).parse(words.join(' '));
    const {changes}=db.prepare('UPDATE support_requests SET response=?,closed=? WHERE id=? AND closed IS NULL')
      .run(response,new Date().toISOString(),z.uuid().parse(id));
    if(!changes) throw new Error('Demande absente ou déjà résolue.');
    console.info('Réponse disponible dans l’espace du praticien.');
  } else if(action==='metrics'){
    console.table(db.prepare('SELECT month,price,event,count,round(seconds * 1.0 / count,1) as avg_seconds FROM pilot_totals ORDER BY month,price,event').all());
    console.table(db.prepare(`SELECT strftime('%Y-%m', created_at/1000,'unixepoch') as month,kind,state,count(*) as calls,sum(units) as units FROM api_usage GROUP BY month,kind,state`).all());
    console.table(db.prepare(`SELECT topic,COUNT(*) AS total,COUNT(closed) AS resolved,round(avg((julianday(closed)-julianday(opened))*24),1) AS hours FROM support_requests GROUP BY topic`).all());
  } else throw new Error('Utilisez inbox, reply <référence> <réponse> ou metrics.');
} finally { db.close(); }
