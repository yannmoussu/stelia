import { useEffect, useRef, useState } from 'react';
import { ClipboardCopy, Download, Printer } from 'lucide-react';
import type { Consultation } from '@stelia/contracts';
import { consultationService } from '../../services/consultationService';
import { errorMessage } from '../../services/http';
import { measureConsultation } from '../../features/measure';
import { asText, exportValidatedReport } from '@stelia/contracts/report';

function printReport(report: ReturnType<typeof exportValidatedReport>) {
  // A separate, non-navigated frame prevents private notes and draft controls
  // from reaching print output. User content is always inserted as plain text.
  const frame = document.createElement('iframe');
  frame.title = 'Impression du compte rendu';
  frame.tabIndex = -1;
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;height:1100px;border:0;';
  document.body.append(frame);
  // Some browsers open the system dialog asynchronously. Keep the document
  // until printing finishes, with a fallback if the event is never delivered.
  const timeout = window.setTimeout(() => frame.remove(), 60_000);
  const cleanup = () => { window.clearTimeout(timeout); frame.remove(); };
  try {
    const page = frame.contentDocument;
    const target = frame.contentWindow;
    if (!page || !target) throw new Error();
    page.documentElement.lang = 'fr';
    page.title = report.title;
    const style = page.createElement('style');
    style.textContent = `
      @page { margin: 20mm 16mm; size: A4; }
      body { font: 11pt/1.5 system-ui, sans-serif; color: #17243b; overflow-wrap: anywhere; }
      h1 { font-size: 19pt; margin-top: 0; }
      h2 { font-size: 13pt; margin: 1.4em 0 .45em; border-bottom: 1px solid #8794ab; break-after: avoid; }
      p { margin: .35em 0; white-space: pre-wrap; }
    `;
    page.head.append(style);
    const add = (tag: 'h1' | 'h2' | 'p', text: string) => {
      const element = page.createElement(tag);
      element.textContent = text;
      page.body.append(element);
    };
    add('h1', report.title);
    report.header.forEach((text) => add('p', text));
    for (const section of report.sections) {
      add('h2', section.label);
      section.lines.forEach((text) => add('p', text));
    }
    target.addEventListener('afterprint', cleanup, { once: true });
    target.print();
    return cleanup;
  } catch (cause) {
    cleanup();
    throw cause;
  }
}

export function ReportExport({ consultation, userId }: { consultation: Consultation; userId: string }) {
  const [feedback, setFeedback] = useState('');
  const pendingPrint = useRef<(() => void) | null>(null);
  const download = useRef<AbortController | null>(null);
  const objectUrl = useRef<string | null>(null);
  const [creating, setCreating] = useState(false);
  useEffect(() => () => {
    pendingPrint.current?.();
    download.current?.abort();
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
  }, [consultation.revision]);

  async function pdf() {
    if (download.current) return;
    const controller = new AbortController();
    download.current = controller;
    setCreating(true);
    setFeedback('');
    try {
      const file = await consultationService.downloadPdf(consultation.id, consultation.revision, userId, controller.signal);
      if (controller.signal.aborted) return;
      const link = document.createElement('a');
      const url = URL.createObjectURL(file);
      objectUrl.current = url;
      link.href = url;
      link.download = 'compte-rendu-v' + consultation.validatedReport!.version + '.pdf';
      document.body.append(link);
      try { link.click(); } finally { link.remove(); }
      window.setTimeout(() => {
        URL.revokeObjectURL(url);
        if (objectUrl.current === url) objectUrl.current = null;
      }, 30_000);
      measureConsultation(userId, consultation.id, 'export');
    } catch (e) {
      if (!controller.signal.aborted) setFeedback(errorMessage(e));
    } finally {
      download.current = null;
      if (!controller.signal.aborted) setCreating(false);
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(asText(exportValidatedReport(consultation)));
      setFeedback('Compte rendu validé copié.');
      measureConsultation(userId, consultation.id, 'export');
    } catch { setFeedback('Copie indisponible. Vous pouvez imprimer le compte rendu.'); }
  }
  function print() {
    setFeedback('');
    try {
      pendingPrint.current?.();
      pendingPrint.current = printReport(exportValidatedReport(consultation));
      measureConsultation(userId, consultation.id, 'export');
    } catch { setFeedback('Impression indisponible dans ce navigateur.'); }
  }
  const style = 'inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-brand-blue hover:border-brand-blue';
  return <div className="mt-4">
    <div className="flex flex-wrap gap-2">
      <button type="button" className="glass-action" disabled={creating} onClick={() => void pdf()}>
        <Download size={17} aria-hidden="true"/>{creating ? 'Création du PDF…' : 'Télécharger le PDF'}
      </button>
      <button type="button" className={style} onClick={() => void copy()}><ClipboardCopy size={16} aria-hidden="true" />Copier le texte</button>
      <button type="button" className={style} onClick={print}><Printer size={16} aria-hidden="true" />Imprimer ou enregistrer en PDF</button>
    </div>
    <p role="status" className="mt-2 text-sm text-slate-600">{feedback}</p>
  </div>;
}
