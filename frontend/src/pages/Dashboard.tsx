import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Files, Plus, Search } from 'lucide-react';
import { patientDisplayName, type ConsultationSummary } from '@stelia/contracts';
import { Navbar } from '../components/layout/Navbar';
import { PageHeader } from '../components/layout/PageHeader';
import { ConsultationList } from '../components/consultation/ConsultationList';
import { consultationService } from '../services/consultationService';
import { ApiError, errorMessage, isAbortError } from '../services/http';
import { SessionRecovery } from '../auth/SessionRecovery';
import { phoneDevice } from '../devices/pairing';
import { ScanCode } from '../devices/ScanCode';
import { useLiveRefresh } from '../hooks/useLiveRefresh';
import { useAuth } from '../auth/context';

const searchable = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('fr-FR');

export function Dashboard() {
  const { session, locked } = useAuth();
  const version = useRef<number | null>(null);
  const pages = useRef(0);
  const [mobile] = useState(phoneDevice);
  const [owner] = useState(() => session!.user);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [consultations, setConsultations] = useState<ConsultationSummary[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [page, setPage] = useState<{ cursor: string | null }>({ cursor: null });
  const load = (cursor: string | null) => {
    setLoading(true);
    setError(null);
    setPage({ cursor });
  };
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
        // Sample before loading so a concurrent write triggers a later refresh.
        const revision = page.cursor ? version.current
          : await consultationService.revision(owner.id, controller.signal).catch(() => null);
        if (controller.signal.aborted) return;
        const { items, nextCursor } = await consultationService.getConsultations(owner.id, page.cursor, controller.signal);
        if (controller.signal.aborted) return;
        version.current = revision;
        pages.current = page.cursor ? pages.current + 1 : 1;
        setConsultations((previous) => {
          const merged = new Map(previous.map((item) => [item.id, item]));
          for (const item of items) merged.set(item.id, item);
          return [...merged.values()];
        });
        setNextCursor(nextCursor);
      })()
      .catch((cause: unknown) => {
        if (controller.signal.aborted || isAbortError(cause)) return;
        setError(errorMessage(cause));
        if (cause instanceof ApiError && cause.status === 401) setNeedsLogin(true);
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [owner.id, page]);

  const offline = useLiveRefresh(!locked && !needsLogin && !loading && !error, 3500, async signal => {
    const current = await consultationService.revision(owner.id, signal);
    if (signal.aborted || current === version.current) return;
    // Rebuild the loaded window, keeping the search and removing deleted rows.
    const rows = new Map<string, ConsultationSummary>();
    let cursor: string | null = null;
    for (let index = 0; index < pages.current; index++) {
      const result = await consultationService.getConsultations(owner.id, cursor, signal);
      if (signal.aborted) return;
      for (const item of result.items) rows.set(item.id, item);
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    version.current = current;
    setConsultations([...rows.values()]);
    setNextCursor(cursor);
  }, () => setNeedsLogin(true));

  const words = searchable(query).trim().split(/\s+/);
  const matches = consultations.filter(({ patient }) => {
    const name = searchable(patientDisplayName(patient));
    return words.every((word) => name.includes(word));
  });

  return <div className="min-h-screen flex flex-col print:hidden"><Navbar /><main className="flex-1 px-4 py-8 sm:px-6 md:p-10 max-w-5xl mx-auto w-full">
    <PageHeader title="Mes consultations" subtitle="Reprenez une saisie ou retrouvez un compte rendu validé.">
      {mobile && !locked && !needsLogin && <ScanCode/>}
      <Link to="/consultation/new" className="glass-action justify-center"><Plus size={18} aria-hidden="true" />Nouvelle consultation</Link>
    </PageHeader>
    {offline && <p role="status" className="mb-4 text-amber-900 text-sm">Synchronisation interrompue. Nouvelle tentative automatique.</p>}
    {consultations.length > 0 && <>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
        <label className="flex items-center px-4 rounded-full border border-white/90 bg-white/75 shadow-sm text-slate-500 gap-2 focus-within:ring-2 focus-within:ring-brand-blue">
          <Search size={17} aria-hidden="true" />
          <span className="sr-only">Rechercher parmi les consultations chargées</span>
          <input type="search" autoComplete="off" className="bg-transparent outline-none min-w-0 w-full py-3 text-sm text-slate-900 sm:w-72"
            value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Nom ou prénom du patient" />
        </label>
        <p role="status" className="text-sm text-slate-600">{matches.length} sur {consultations.length} dossier{consultations.length > 1 ? 's chargés' : ' chargé'}</p>
      </div>
      {matches.length ? <ConsultationList consultations={matches} />
        : <p>Aucun résultat parmi les consultations chargées.</p>}
    </>}
    {loading ? <p role="status" className="py-6 text-slate-600">Chargement des consultations…</p>
      : error ? <div className="py-6">
        <p role="alert" className="text-red-700">{error}</p>
        <button type="button" onClick={() => load(page.cursor)} className="mt-3 text-brand-blue">Réessayer</button>
      </div> : consultations.length === 0 ? <div className="rounded-3xl border border-white bg-white/65 backdrop-blur-xl shadow-sm text-center px-6 py-16">
        <Files aria-hidden="true" className="text-brand-blue mx-auto mb-4" />
        <p className="text-slate-700">Aucune consultation. Créez votre première consultation pour commencer.</p>
      </div> : nextCursor && <button className="block my-5 mx-auto rounded-full bg-white/80 px-5 py-3 text-brand-blue font-medium text-sm shadow-sm"
        type="button" onClick={() => load(nextCursor)}>Charger la suite</button>}
    {needsLogin && <SessionRecovery username={owner.username} onSuccess={() => { setNeedsLogin(false); if (error) load(page.cursor); }} />}
  </main></div>;
}
