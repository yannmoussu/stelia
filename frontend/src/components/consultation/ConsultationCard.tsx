import { Link } from 'react-router-dom';
import { CONSULTATION_TYPE_LABELS, patientDisplayName, type ConsultationSummary, type ConsultationStatus } from '@stelia/contracts';
import { ChevronRight, FileText, Mic } from 'lucide-react';
import { DownloadPdf } from './DownloadPdf';
import { useAuth } from '../../auth/context';
import { phoneDevice } from '../../devices/pairing';

const styles: Record<ConsultationStatus, string> = {
  draft: 'bg-slate-100 text-slate-700',
  in_progress: 'bg-sky-100 text-sky-900',
  completed: 'bg-emerald-100 text-emerald-900',
};
const labels: Record<ConsultationStatus, string> = { draft: 'Brouillon', in_progress: 'En cours', completed: 'Validé' };

export function ConsultationCard({ consultation }: { consultation: ConsultationSummary }) {
  const { id, status, patient, consultationDate, consultationType } = consultation;
  const { session, locked } = useAuth();
  const mobile = phoneDevice();
  const target = '/consultation/' + id;
  return (
    <article aria-labelledby={'patient-' + id} className="flex items-center flex-wrap rounded-2xl bg-white/70 backdrop-blur-lg border border-white shadow-sm hover:border-brand-blue transition-colors">
      <Link to={target} className="group flex gap-3 grow basis-44 min-w-0 items-center p-4 sm:px-5 rounded-2xl">
        <span className="hidden sm:grid place-items-center size-11 bg-white/80 rounded-xl text-brand-blue shadow-sm shrink-0">
          <FileText size={20} aria-hidden="true" />
        </span>
        <div className="flex-1 min-w-0 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h2 id={'patient-' + id} className="font-semibold text-slate-900 group-hover:text-brand-blue [overflow-wrap:anywhere]">{patientDisplayName(patient)}</h2>
            <p className="mt-1 text-sm text-slate-600">{CONSULTATION_TYPE_LABELS[consultationType]} · <time dateTime={consultationDate}>{new Date(`${consultationDate}T12:00:00`).toLocaleDateString('fr-FR')}</time></p>
          </div>
          <span className={`w-fit shrink-0 px-3 py-1 text-xs font-medium rounded-full ${styles[status]}`}>{labels[status]}</span>
        </div>
        {!mobile && <ChevronRight size={18} className="shrink-0 text-slate-500 group-hover:text-brand-blue" aria-hidden="true" />}
      </Link>
      {status === 'completed' && session && !locked
        ? <div className="px-2"><DownloadPdf key={consultation.revision} userId={session.user.id} consultation={consultation} compact/></div>
        : mobile && <Link className="contact min-h-11 px-4" to={target} state={{phone:true}}><Mic size={17} aria-hidden="true"/>Dicter</Link>}
    </article>
  );
}
