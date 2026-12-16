import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useBlocker, useParams } from 'react-router-dom';
import { patientDisplayName, CONSULTATION_TYPE_LABELS, type Consultation } from '@stelia/contracts';
import { asText, exportValidatedReport } from '@stelia/contracts/report';
import { currentProposal, reviewCommand, type ReportDraft } from '../domain/reportDraft';
import { ReportReview } from '../components/consultation/ReportReview';
import { useCapabilities } from '../features/capabilities';
import { Dictation } from '../devices/Dictation';
import { Dialog } from '../components/common/Dialog';
import { Navbar } from '../components/layout/Navbar';
import { PageHeader } from '../components/layout/PageHeader';
import type { RecorderHandle } from '../components/recorder/RecorderPanel';
import { TranscriptBox } from '../components/recorder/TranscriptBox';
import { PatientPanel } from '../components/consultation/PatientPanel';
import { MedicalReportEditor } from '../components/consultation/MedicalReportEditor';
import { consultationService } from '../services/consultationService';
import { ApiError, errorMessage, isAbortError } from '../services/http';
import { useLiveRefresh } from '../hooks/useLiveRefresh';
import { useConsultationDraft } from '../hooks/useConsultationDraft';
import { useAuth } from '../auth/context';
import { SessionRecovery } from '../auth/SessionRecovery';

export function ConsultationWorkspace() {
  const { id } = useParams<{ id: string }>();
  const { session } = useAuth();
  if (!id || !session) return <main>Identifiant de consultation manquant.</main>;
  return <WorkspaceLoader key={`${session.user.id}:${id}`} id={id} userId={session.user.id} username={session.user.username} />;
}

function WorkspaceLoader({ id, userId, username }: { id: string; userId: string; username: string }) {
  const [consultation, setConsultation] = useState<Consultation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [expired, setExpired] = useState(false);
  const retry = () => {
    setExpired(false);
    setLoading(true);
    setError(null);
    setAttempt((value) => value + 1);
  };
  useEffect(() => {
    const controller = new AbortController();
    consultationService.getConsultation(id, userId, controller.signal)
      .then((data) => { if (!controller.signal.aborted) setConsultation(data); })
      .catch((cause: unknown) => {
        if (controller.signal.aborted || isAbortError(cause)) return;
        if (cause instanceof ApiError && cause.status === 401) setExpired(true);
        else if (cause instanceof ApiError && cause.status === 404) setNotFound(true);
        else setError(errorMessage(cause));
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [id, userId, attempt]);
  if (!loading && consultation && !error && !notFound) return <Workspace initial={consultation} />;
  return <div className="min-h-screen"><Navbar /><main className="p-8 max-w-4xl mx-auto">
    {expired ? <SessionRecovery username={username} onSuccess={retry} />
      : loading ? <p role="status">Chargement de la consultation…</p> : notFound ? <h1 className="text-xl font-bold">Consultation introuvable</h1> : <p role="alert" className="text-red-700">{error}</p>}
    {!loading && error && <button type="button" onClick={retry} className="mt-4 text-brand-blue">Réessayer</button>}
    <Link to="/app" className="block mt-6 text-brand-blue">Retour aux consultations</Link>
  </main></div>;
}

function Workspace({ initial }: { initial: Consultation }) {
  const { session, locked } = useAuth();
  const [owner] = useState(() => session!.user);
  const capabilities = useCapabilities();
  const { consultation, text, dirty, status, error, failureStatus, draft } = useConsultationDraft(initial, owner.id, locked);
  const recorder = useRef<RecorderHandle>(null);
  const [speechActive, setSpeechActive] = useState(false);
  const attachRecorder = useCallback((handle: RecorderHandle | null) => {
    recorder.current = handle;
    if (!handle) setSpeechActive(false);
  }, []);
  const [pending, setPending] = useState(false);
  const [operationError, setOperationError] = useState<string | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const recovering = needsLogin || failureStatus === 401;
  const [remoteConflict, setRemoteConflict] = useState<Consultation | null>(null);
  const [correction, setCorrection] = useState<ReportDraft | null>(null);
  const [generating, setGenerating] = useState(false);
  const report = correction ?? currentProposal(consultation);
  const reportDirty = correction !== null;
  const [reviewedTranscript, setReviewedTranscript] = useState<string | null>(null);
  const reviewed = reviewedTranscript !== null && reviewedTranscript === text;
  const [leaveError, setLeaveError] = useState<string | null>(null);
  const [leaveAttempt, setLeaveAttempt] = useState(0);
  const action = useRef<Promise<void> | null>(null);
  const reportDirtyRef = useRef(reportDirty);
  const editReport = (next: ReportDraft | null) => {
    reportDirtyRef.current = next !== null;
    setCorrection(next);
    setReviewedTranscript(null);
    setOperationError(null);
  };
  const unsaved = dirty || status === 'saving' || speechActive || pending || reportDirty;
  const blocker = useBlocker(unsaved);
  const [remoteUpdate, setRemoteUpdate] = useState<Consultation | null>(null);
  const [deleted, setDeleted] = useState(false);
  const [lastSync, setLastSync] = useState('');
  const applyRemote = (next: Consultation) => {
    if (!draft.acceptRemote(next)) return;
    setRemoteUpdate(null);
    setReviewedTranscript(null);
    setOperationError(null);
    setLastSync(new Date().toLocaleTimeString('fr-FR'));
  };
  const canRefresh = !locked && !recovering && !pending && !speechActive && !dirty && status === 'idle' && !deleted;
  const offline = useLiveRefresh(canRefresh, 1600, async signal => {
    try {
      const revision = await consultationService.revision(owner.id, signal, initial.id);
      if (signal.aborted || revision <= draft.getSnapshot().consultation.revision) return;
      const next = remoteUpdate?.revision === revision ? remoteUpdate
        : await consultationService.getConsultation(initial.id, owner.id, signal);
      if (signal.aborted || next.id !== initial.id || next.revision <= draft.getSnapshot().consultation.revision) return;
      if (reportDirtyRef.current) setRemoteUpdate(next);
      else applyRemote(next);
    } catch (cause) {
      if (!signal.aborted && cause instanceof ApiError && cause.status === 404) setDeleted(true);
      else throw cause;
    }
  }, () => setNeedsLogin(true));
  const remotePending = !!remoteUpdate && remoteUpdate.revision > consultation.revision;

  const flush = useCallback(async () => {
    let speechError: unknown;
    try { await recorder.current?.stop(); } catch (cause) { speechError = cause; }
    await draft.save();
    if (speechError) throw speechError;
  }, [draft]);

  // On a phone the browser may suspend the tab as soon as the screen locks.
  // Stop capture, then flush any late final words through the normal serial writer.
  useEffect(() => {
    if (!speechActive || locked || recovering || pending) return;
    const finish = () => {
      if (document.hidden) void flush().catch((cause: unknown) => setOperationError(errorMessage(cause)));
    };
    document.addEventListener('visibilitychange', finish);
    return () => document.removeEventListener('visibilitychange', finish);
  }, [speechActive, locked, recovering, pending, flush]);

  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!unsaved) return;
      event.preventDefault(); event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [unsaved]);

  useEffect(() => {
    if (blocker.state !== 'blocked' || locked || recovering) return;
    let active = true;
    const proceed = blocker.proceed;
    void (async () => {
      try {
        await action.current;
        if (!active) return;
        if (reportDirtyRef.current && leaveAttempt === 0) {
          setLeaveError('Les modifications du compte rendu ne sont pas encore validées.');
          return;
        }
        await flush();
        if (active) proceed();
      } catch (cause) {
        if (active) setLeaveError(errorMessage(cause));
      }
    })();
    // Escape, a newer navigation, or unmount can supersede an in-flight save.
    return () => { active = false; };
  }, [blocker, flush, leaveAttempt, locked, recovering]);

  const stay = () => {
    setLeaveError(null);
    setLeaveAttempt(0);
    blocker.reset?.();
  };

  const run = (task: () => Promise<void>) => {
    if (action.current) return;
    setPending(true); setOperationError(null);
    action.current = task().catch((cause: unknown) => {
      setOperationError(errorMessage(cause));
      if (cause instanceof ApiError && cause.status === 401) setNeedsLogin(true);
      if (cause instanceof ApiError && cause.status === 409 && (!cause.code || ['REVISION_CONFLICT', 'STALE_PROPOSAL', 'STALE_AMENDMENT'].includes(cause.code))) draft.markConflict(cause);
    }).finally(() => { action.current = null; setPending(false); });
  };
  const generate = () => run(async () => {
    setGenerating(true);
    try {
      await flush();
      const current = draft.getSnapshot().consultation;
      const result = await consultationService.structure(current.id, current.revision, owner.id);
      draft.acceptServerResult(result);
      editReport(null);
    } finally { setGenerating(false); }
  });
  const validate = () => run(async () => {
    if (!report || !reviewed || !report.data.conclusion.synthese_clinique?.trim()) {
      throw new Error('Renseignez une synthèse clinique et confirmez la relecture avant de valider.');
    }
    await flush();
    const current = draft.getSnapshot().consultation;
    const command = reviewCommand(report, current, reviewedTranscript);
    const result = await consultationService.review(current.id, command, owner.id);
    draft.acceptServerResult(result);
    editReport(null);
  });
  const buttonStyle = 'glass-action disabled:opacity-50';
  const synced = canRefresh && !offline && !remotePending;
  const printable = synced && consultation.validatedReport?.sourceTranscript === text;

  return <>
    {/* Browser print shortcut must never include the draft or private notes. */}
    <article aria-hidden="true" className="hidden print:block whitespace-pre-wrap [overflow-wrap:anywhere] text-[11pt] leading-relaxed">
      {printable ? asText(exportValidatedReport(consultation)) : 'Aucun compte rendu validé disponible pour impression.'}
    </article>
    <div className="min-h-screen flex flex-col print:hidden"><Navbar /><main className="flex-1 p-4 sm:p-6 md:p-10 max-w-7xl [overflow-wrap:anywhere] mx-auto w-full">
    <Link to="/app" className="inline-flex text-sm text-slate-600 hover:text-brand-blue mb-4">Retour aux consultations</Link>
    <PageHeader title={`Consultation — ${patientDisplayName(consultation.patient)}`} subtitle={CONSULTATION_TYPE_LABELS[consultation.consultationType]} />
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
      <section className="lg:col-span-5 min-w-0 glass-panel p-4 sm:p-6 flex flex-col gap-5 self-start" aria-labelledby="observations-title">
        <h2 id="observations-title" className="text-lg font-bold">Observations</h2>
        {deleted ? <p role="alert" className="text-sm text-red-700">Cette consultation a été supprimée sur un autre appareil. La sauvegarde et l’export ne sont plus disponibles.</p>
          : offline ? <p role="status" className="text-sm text-amber-900">Synchronisation interrompue. Nouvelle tentative automatique.</p>
          : lastSync && <p role="status" className="text-sm text-emerald-800">Mise à jour reçue à {lastSync}</p>}
        {remotePending && <div className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-950" role="status">
          <p>La consultation a changé sur un autre appareil. Vos corrections sont conservées. Relisez le compte rendu après la mise à jour.</p>
          <button type="button" disabled={!canRefresh} className="mt-2 text-brand-blue font-semibold" onClick={() => applyRemote(remoteUpdate)}>Actualiser en gardant mes corrections</button>
        </div>}
        {capabilities.pilot && <p className="text-sm font-semibold text-blue-900">Espace pilote · Cas fictifs uniquement.</p>}
        {!locked && !recovering && !deleted &&
          <Dictation owner={owner.id} consultationId={consultation.id} recorder={attachRecorder}
            busy={pending} recording={speechActive} ready={synced} onFinalSegment={draft.append}
            onActivityChange={setSpeechActive} onExpired={() => setNeedsLogin(true)} />}

        <TranscriptBox text={text} onChange={draft.edit} disabled={pending || deleted} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p role="status" className={`text-sm ${error ? 'text-red-700' : 'text-slate-600'}`}>{status === 'saving' ? 'Sauvegarde en cours…' : error ? 'Brouillon non sauvegardé' : dirty ? 'Modifications à sauvegarder' : 'Toutes les observations sont sauvegardées'}</p>
          <button type="button" onClick={() => run(flush)} disabled={pending || deleted || status === 'saving' || (!dirty && !speechActive)} className={buttonStyle}>Sauvegarder</button>
        </div>
        {error && <p role="alert" className="text-red-700 text-sm">{error}</p>}
        {status === 'conflict' && <div className="border border-amber-300 bg-amber-50 p-3 rounded-md text-sm">
          <p>Le dossier a changé sur le serveur. Votre texte est conservé ici. Comparez les versions avant de sauvegarder.</p>
          <button type="button" onClick={() => run(async () => { setRemoteConflict(await consultationService.getConsultation(consultation.id, owner.id)); })} disabled={pending} className="text-brand-blue mt-2">Comparer la version serveur</button>
          {remoteConflict && <div className="mt-3"><p className="font-semibold">Observations enregistrées sur le serveur</p><pre className="whitespace-pre-wrap text-sm max-h-60 overflow-auto mt-2">{remoteConflict.transcript || 'Aucune observation'}</pre>
            {remoteConflict.reportProposal && <details className="mt-3"><summary className="font-medium cursor-pointer">Proposition actuelle sur le serveur</summary><MedicalReportEditor data={remoteConflict.reportProposal.data} idPrefix="conflict-proposal" /></details>}
            <p className="mt-3">Les corrections locales du compte rendu sont conservées et devront être relues avant validation.</p>{remoteConflict.validatedReport && <details className="mt-3"><summary className="font-medium cursor-pointer">Compte rendu validé sur le serveur</summary><MedicalReportEditor data={remoteConflict.validatedReport.data} idPrefix="conflict-report" /></details>}
            <div className="flex flex-col gap-2 mt-3">
              <button type="button" onClick={() => run(async () => { draft.rebaseForConfirmedSave(remoteConflict); setRemoteConflict(null); setReviewedTranscript(null); await draft.save(); })} disabled={pending} className={buttonStyle}>Utiliser cette révision et sauvegarder mon texte</button>
              <button type="button" onClick={() => { if (window.confirm('Abandonner votre texte local et récupérer la version serveur ?')) { draft.replaceWithServer(remoteConflict); setRemoteConflict(null); setReviewedTranscript(null); } }} disabled={pending} className="text-gray-600">Abandonner mon texte local</button>
            </div>
          </div>}
        </div>}
      </section>
      <div className="lg:col-span-7 min-w-0 flex flex-col gap-6">
        <section className="glass-panel p-4 sm:p-6"><h2 className="text-lg font-bold mb-5">Informations patient</h2><PatientPanel consultation={consultation} /></section>
        <ReportReview
          userId={owner.id}
          consultation={consultation}
          text={text}
          draft={report}
          modified={reportDirty}
          ai={capabilities.ai}
          pending={pending || status === 'conflict' || locked || recovering || deleted || remotePending}
          synced={synced}
          generating={generating}
          reviewed={reviewed}
          error={error === operationError ? null : operationError}
          onEdit={editReport}
          onReview={(value) => setReviewedTranscript(value ? text : null)}
          onValidate={validate}
          onGenerate={generate}
        />
      </div>
    </div>
    {recovering && <SessionRecovery username={owner.username} onSuccess={() => { setNeedsLogin(false); setOperationError(null); if (draft.getSnapshot().failureStatus === 401) run(flush); }} />}
    {blocker.state === 'blocked' && !recovering && <Dialog labelledBy="leave-title" onEscape={stay}>
      <h2 id="leave-title" className="font-bold text-lg mb-3">Quitter la consultation</h2>
      <p role={leaveError ? 'alert' : 'status'} className="text-sm mb-4">{leaveError || 'Finalisation de la dictée et sauvegarde des observations…'}</p>
      {leaveError && <div className="flex flex-wrap gap-3">
        <button type="button" onClick={stay} className={buttonStyle}>Rester sur la consultation</button>
        <button type="button" onClick={() => { setLeaveError(null); setLeaveAttempt((value) => value + 1); }} className="text-brand-blue text-sm">{reportDirty ? 'Sauvegarder les observations et abandonner les corrections' : 'Réessayer la sauvegarde et quitter'}</button>
        <button type="button" onClick={() => { if (window.confirm('Quitter et perdre toutes les modifications non sauvegardées ?')) { draft.dispose(); blocker.proceed(); } }} className="text-red-700 text-sm">Quitter sans sauvegarder</button>
      </div>}
    </Dialog>}
    </main></div>
  </>;
}
