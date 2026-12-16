import { useRef } from 'react';
import { createEmptyMedicalReport, type Consultation } from '@stelia/contracts';
import { useCapabilities } from '../../features/capabilities';
import { measure } from '../../features/measure';
import { currentProposal, sourceMatches, type ReportDraft } from '../../domain/reportDraft';
import { MedicalReportEditor } from './MedicalReportEditor';
import { ReportExport } from './ReportExport';

interface Props {
  consultation: Consultation;
  userId: string;
  text: string;
  draft: ReportDraft | null;
  modified: boolean;
  ai: boolean;
  pending: boolean;
  synced: boolean;
  generating: boolean;
  reviewed: boolean;
  error: string | null;
  onEdit: (report: ReportDraft | null) => void;
  onReview: (value: boolean) => void;
  onValidate: () => void;
  onGenerate: () => void;
}

const primary = 'glass-action disabled:opacity-50';
const secondary = 'text-brand-blue text-sm font-medium disabled:opacity-50';

export function ReportReview({
  consultation, userId, text, draft, modified, ai, pending, synced, generating, reviewed, error, onEdit, onReview, onValidate, onGenerate,
}: Props) {
  const { localGemini } = useCapabilities();
  const edited = useRef(new Set<string>());
  const { validatedReport: validated, reportHistory } = consultation;
  const outdated = validated && (validated.sourceTranscript !== text || text !== consultation.transcript);
  const stale = draft && !sourceMatches(draft, consultation, text);
  const canReplace = () => !modified || window.confirm('Abandonner les modifications non validées du compte rendu ?');
  const synthesis = draft?.data.conclusion.synthese_clinique?.trim();

  return <section className="glass-panel p-4 sm:p-6" aria-labelledby="report-title">
    <h2 id="report-title" className="text-lg font-bold mb-3">Compte rendu médical</h2>
    {localGemini && <div className="mb-4 rounded-xl bg-blue-50 text-blue-950 p-4 text-sm">
      <strong>Essai Gemini · Cas fictifs uniquement</strong>
      <p className="mt-1">Le bouton de génération envoie tout le texte des observations à Google.
        Retirez les informations personnelles avant l’envoi. Vérifiez chaque mesure et chaque œil avant de valider.</p>
      <p className="mt-2">Cet espace est temporaire. Téléchargez votre PDF avant de fermer le serveur local.</p>
    </div>}
    {!localGemini && <p className="text-sm text-slate-600 mb-4">{ai
      ? 'La génération envoie vos observations au service IA configuré. Relisez chaque valeur avant validation.'
      : 'La génération assistée est indisponible. Vous pouvez rédiger et valider un compte rendu manuellement.'}</p>}
    <div className="flex items-center flex-wrap gap-3 mb-4">
      {ai && <button type="button" onClick={onGenerate} disabled={pending || modified || !text.trim()} className={primary}>
        {generating ? 'Génération en cours…' : 'Générer une proposition'}
      </button>}
      <button type="button" disabled={pending} className={ai ? secondary : primary} onClick={() => {
        if (canReplace()) onEdit({ data: createEmptyMedicalReport(), source: 'manual' });
      }}>Rédiger manuellement</button>
      {validated && !outdated && !consultation.reportProposal && !modified && (
        <button type="button" disabled={pending} className={secondary} onClick={() => onEdit({
          source: 'amendment', amendmentOf: validated.id, data: validated.data,
        })}>Corriger la version validée</button>
      )}
      {modified && <button type="button" disabled={pending} className="text-slate-600 text-sm" onClick={() => { if (canReplace()) onEdit(null); }}>
        {draft?.source === 'manual' ? 'Abandonner la rédaction' : 'Abandonner les corrections'}
      </button>}
    </div>
    {error && <p role="alert" className="text-red-700 text-sm mb-4">{error}</p>}
    {draft && <div className="space-y-4">
      <h3 className="font-semibold">{draft.source === 'manual' ? 'Rédaction manuelle'
        : draft.source === 'amendment' ? 'Correction du compte rendu validé' : 'Proposition à relire'}</h3>
      {stale && <div role="alert" className="rounded-xl bg-amber-50 p-4 text-amber-950 text-sm space-y-3">
        <p>Les observations ou la version source ont changé. Vos corrections sont conservées. Pour les reprendre, vérifiez-les à nouveau en rédaction manuelle.</p>
        <button type="button" className={secondary} disabled={pending} onClick={() => onEdit({ source: 'manual', data: draft.data })}>Reprendre en rédaction manuelle</button>
        {currentProposal(consultation) && <button type="button" className={secondary} disabled={pending} onClick={() => {
          if (canReplace()) onEdit(null);
        }}>Afficher la proposition actuelle</button>}
      </div>}
      <MedicalReportEditor data={draft.data} disabled={pending} idPrefix="draft-report" onChange={(data) => {
        onEdit({ ...draft, data });
        if (draft.source === 'manual') return;
        const id = draft.source === 'proposal' ? draft.proposalId : draft.amendmentOf;
        if (!edited.current.has(id)) {
          edited.current.add(id);
          measure(userId, 'correction');
        }
      }} />
      <p className="text-xs text-slate-600">Les corrections restent dans cet onglet jusqu’à validation. Les versions déjà validées sont conservées.</p>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={reviewed} onChange={(event) => onReview(event.target.checked)} disabled={pending || Boolean(stale)} /><span>J’ai relu les observations et vérifié les données, les unités et la conclusion du compte rendu.</span></label>
      <button type="button" onClick={onValidate} disabled={pending || !reviewed || Boolean(stale) || !synthesis} className={primary}>Valider le compte rendu</button>
      {!synthesis && <p className="text-xs text-gray-500">Une synthèse clinique est nécessaire pour valider.</p>}
    </div>}
    {validated && <div className="mt-6 pt-5 border-t border-gray-200">
      <h3 className="font-semibold mb-2">{outdated ? 'Compte rendu précédemment validé' : 'Compte rendu validé'}</h3>
      <p className="text-sm text-slate-600 mb-3">Version {validated.version} · {new Date(validated.reviewedAt).toLocaleString('fr-FR')}.{outdated
        ? ' Les observations ont changé. Ce compte rendu reste associé à leur version précédente.'
        : synced ? ' Seul ce compte rendu est inclus dans l’export.' : ' Export disponible après synchronisation.'}</p>
      {!outdated && synced && <div className="mb-4"><ReportExport key={consultation.revision} userId={userId} consultation={consultation} /></div>}
      <MedicalReportEditor data={validated.data} idPrefix="validated-report" />
    </div>}
    {reportHistory.length > 0 && <div className="mt-6 border-t border-slate-200 pt-4">
      <h3 className="font-semibold mb-3">Historique des versions</h3>
      {reportHistory.slice().reverse().map((previous) => <details key={previous.id} className="my-2 rounded-xl bg-slate-50 p-3">
        <summary className="cursor-pointer text-sm font-medium">Version {previous.version} · {new Date(previous.reviewedAt).toLocaleString('fr-FR')}</summary>
        <div className="mt-3"><MedicalReportEditor data={previous.data} idPrefix={`history-${previous.id}`} /></div>
      </details>)}
    </div>}
  </section>;
}
