import { Link } from 'react-router-dom';
import { CONSULTATION_TYPE_LABELS, patientDisplayName, type ConsultationSummary, type ConsultationStatus } from '@stelia/contracts';
import { ChevronRight, FileText } from 'lucide-react';

const styles: Record<ConsultationStatus, string> = {
  draft: 'bg-slate-100 text-slate-700',
  in_progress: 'bg-sky-100 text-sky-900',
  completed: 'bg-emerald-100 text-emerald-900',
};
const labels: Record<ConsultationStatus, string> = { draft: 'Brouillon', in_progress: 'En cours', completed: 'Validé' };

export function ConsultationCard({ consultation }: { consultation: ConsultationSummary }) {
  const { id, status, patient, consultationDate, consultationType } = consultation;
  return (
    <Link to={`/consultation/${id}`} className="group flex gap-4 items-center rounded-2xl bg-white/70 backdrop-blur-lg border border-white p-4 sm:px-5 shadow-sm hover:border-brand-blue transition-colors">
      <span className="hidden sm:grid place-items-center size-11 bg-white/80 rounded-xl text-brand-blue shadow-sm shrink-0">
        <FileText size={20} aria-hidden="true" />
      </span>
      <div className="flex-1 min-w-0 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="font-semibold text-slate-900 group-hover:text-brand-blue [overflow-wrap:anywhere]">{patientDisplayName(patient)}</h2>
          <p className="mt-1 text-sm text-slate-600">{CONSULTATION_TYPE_LABELS[consultationType]} · <time dateTime={consultationDate}>{new Date(`${consultationDate}T12:00:00`).toLocaleDateString('fr-FR')}</time></p>
        </div>
        <span className={`w-fit shrink-0 px-3 py-1 text-xs font-medium rounded-full ${styles[status]}`}>{labels[status]}</span>
      </div>
      <ChevronRight size={18} className="shrink-0 text-slate-500 group-hover:text-brand-blue" aria-hidden="true" />
    </Link>
  );
}
