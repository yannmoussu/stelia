import { useLayoutEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import type { ConsultationSummary } from '@stelia/contracts';
import { consultationService } from '../../services/consultationService';
import { errorMessage } from '../../services/http';
import { measureConsultation } from '../../features/measure';

interface Props {
  consultation: Pick<ConsultationSummary, 'id' | 'revision'>;
  userId: string;
  version?: number;
  compact?: boolean;
}

export function DownloadPdf({ consultation, userId, version, compact }: Props) {
  const { id, revision } = consultation;
  const [feedback, setFeedback] = useState('');
  const download = useRef<AbortController | null>(null);
  const objectUrl = useRef<string | null>(null);
  const [creating, setCreating] = useState(false);
  useLayoutEffect(() => () => {
    download.current?.abort();
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
  }, [id, revision, userId]);

  async function pdf() {
    if (download.current) return;
    const controller = new AbortController();
    download.current = controller;
    setCreating(true);
    setFeedback('');
    try {
      const file = await consultationService.downloadPdf(id, revision, userId, controller.signal);
      if (controller.signal.aborted) return;
      const link = document.createElement('a');
      const url = URL.createObjectURL(file);
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = url;
      link.href = url;
      link.download = version ? 'compte-rendu-v' + version + '.pdf' : 'compte-rendu.pdf';
      document.body.append(link);
      try { link.click(); } finally { link.remove(); }
      window.setTimeout(() => {
        if (objectUrl.current === url) {
          URL.revokeObjectURL(url);
          objectUrl.current = null;
        }
      }, 30_000);
      measureConsultation(userId, id, 'export');
    } catch (e) {
      if (!controller.signal.aborted) setFeedback(errorMessage(e));
    } finally {
      download.current = null;
      if (!controller.signal.aborted) setCreating(false);
    }
  }

  return <div>
    <button type="button" className={compact ? 'contact min-h-11 px-3' : 'glass-action'} disabled={creating}
      aria-label={creating ? 'Création du PDF…' : 'Télécharger le PDF'} onClick={() => void pdf()}>
      <Download size={17} aria-hidden="true"/>{creating ? 'Création du PDF…' : compact ? 'PDF' : 'Télécharger le PDF'}
    </button>
    {feedback && <p role="alert" className="text-sm text-red-700 mt-1 max-w-xs">{feedback}</p>}
  </div>;
}
