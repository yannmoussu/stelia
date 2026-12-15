import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { z } from 'zod';
import { useAuth } from '../auth/context';
import { errorMessage, request } from '../services/http';
import { measure } from '../features/measure';
import { labels, topicSchema, type Topic } from './topics';

const tickets = z.array(z.object({ id: z.uuid(), topic: topicSchema, opened: z.string(), response: z.string().nullable(), closed: z.string().nullable() }));
export function SupportRequests() {
  const { session } = useAuth();
  const owner = session!.user.id;
  const [params] = useSearchParams();
  const requested = topicSchema.safeParse(params.get('topic')).success;
  useEffect(() => {
    if (requested) document.getElementById('assistance')?.scrollIntoView?.({ block:'center' });
  }, [requested]);
  const [topic, setTopic] = useState<Topic>(topicSchema.catch('other').parse(params.get('topic')));
  const [records, setRecords] = useState<z.infer<typeof tickets>>([]);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    request('/support', tickets, { signal:controller.signal, headers:{'X-Stelia-User':owner} })
      .then(rows => { if (!controller.signal.aborted) { setRecords(rows); setError(''); } })
      .catch((cause:unknown) => { if (!controller.signal.aborted) setError(errorMessage(cause)); });
    return () => controller.abort();
  }, [owner, refresh]);
  const send = async () => {
    if (busy) return;
    setBusy(true); setError(''); setConfirmed(false);
    try {
      await request('/support', z.object({ id:z.uuid() }), {
        method:'POST', headers:{ 'X-Stelia-User':owner }, body:JSON.stringify({ topic }),
      });
      setConfirmed(true); setRefresh(value => value + 1);
      measure(owner, 'help');
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  };
  return <section className="glass-panel p-6 space-y-4 mt-6" id="assistance">
    <h2 className="text-xl font-bold">Assistance</h2>
    <p className="text-sm text-slate-600"><Link to="/aide" className="text-brand-blue font-semibold">Consultez les guides</Link> ou adressez une demande à l’équipe. Seuls votre compte et le motif seront associés à la demande. Les réponses apparaîtront ici.</p>
    <div className="flex gap-3 flex-wrap items-center">
      <select aria-label="Motif de la demande" disabled={busy} className="p-3 text-sm max-w-full" value={topic}
        onChange={event => { setTopic(topicSchema.parse(event.target.value)); setConfirmed(false); }}>
        {topicSchema.options.map(value => <option key={value} value={value}>{labels[value]}</option>)}
      </select>
      <button className="glass-action" disabled={busy} onClick={() => void send()}>{busy?'Envoi…':'Envoyer la demande'}</button>
      <button className="text-brand-blue text-sm" onClick={()=>setRefresh(value => value+1)}>Actualiser</button>
    </div>
    {confirmed && <p role="status">Votre demande est enregistrée. Une seule demande reste ouverte par motif.</p>}
    {error && <p role="alert" className="text-red-700">{error}</p>}
    <ul className="divide-y divide-slate-200">
      {records.map(row => <li key={row.id} className="py-3 text-sm">
        <strong>{labels[row.topic]}</strong> · {new Date(row.opened).toLocaleDateString('fr-FR')} · {row.closed?'Réponse reçue':'En attente'}
        {row.response && <p className="mt-2 break-words">{row.response}</p>}
      </li>)}
    </ul>
  </section>;
}
