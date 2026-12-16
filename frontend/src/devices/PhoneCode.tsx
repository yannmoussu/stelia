import { useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw, ScanLine } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import type { Pairing } from '@stelia/contracts';
import { errorMessage } from '../services/http';
import { useLiveRefresh } from '../hooks/useLiveRefresh';
import { pairing } from './pairing';

interface Props { owner: string; consultationId: string; onExpired: () => void }

export function PhoneCode({ owner, consultationId, onExpired }: Props) {
  const [attempt, setAttempt] = useState(0);
  const [ticket, setTicket] = useState<Pairing | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [error, setError] = useState('');
  const [state, setState] = useState<'waiting'|'expired'|'claimed'>('waiting');

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number | undefined;
    let id: string | undefined;
    // Do not issue a second live ticket during React's mount/cleanup probe.
    queueMicrotask(async () => {
      if (signal.aborted) return;
      try {
        const start = Date.now();
        const result = await pairing.issue(owner, consultationId, signal);
        if (signal.aborted) return;
        id = result.id;
        setTicket(result);
        const tick = () => {
          const left = Math.max(0, Math.ceil((start + result.expiresIn - Date.now()) / 1000));
          setRemaining(left);
          if (!left) {
            clearInterval(timer);
            setState(current => current === 'waiting' ? 'expired' : current);
          }
        };
        timer = window.setInterval(tick, 1000);
        tick();
      } catch (e) { if (!signal.aborted) setError(errorMessage(e)); }
    });
    return () => {
      clearInterval(timer);
      controller.abort();
      if (id) void pairing.cancel(owner, id).catch(() => undefined);
    };
  }, [owner, consultationId, attempt]);

  const offline = useLiveRefresh(!!ticket && state === 'waiting', 1200, async signal => {
    const result = await pairing.status(owner, ticket!.id, signal);
    if (!signal.aborted) setState(result.state);
  }, onExpired);
  const refresh = () => {
    setError('');
    setTicket(null);
    setState('waiting');
    setAttempt(n => n + 1);
  };

  if (state === 'claimed') return <div role="status" className="rounded-2xl bg-emerald-50 p-4 text-emerald-900 text-sm">
    <strong className="flex items-center gap-2"><CheckCircle2 size={18}/>Consultation ouverte sur le téléphone</strong>
    <p className="mt-1">Touchez « Dicter » sur le téléphone. Les observations sauvegardées s’affichent ici.</p>
  </div>;
  if (state === 'expired' || error) return <div className="text-center text-sm space-y-3">
    <p role="status">{error || 'Le QR code a expiré.'}</p>
    <button className="contact" type="button" onClick={refresh}><RefreshCw size={16}/>Générer un nouveau QR code</button>
  </div>;
  if (!ticket) return <p role="status">Préparation du QR code…</p>;
  return <div className="text-sm text-center text-slate-600 space-y-3">
    <p>Dans Stelia sur votre téléphone, touchez <strong>Scanner un QR code</strong> ou utilisez l’appareil photo.</p>
    <QRCodeSVG value={window.location.origin + '/dicter#' + ticket.token} size={212} level="M" marginSize={4}
      fgColor="#0c1937" role="img" aria-label="QR code de la consultation" className="mx-auto max-w-full h-auto rounded-2xl shadow-sm"/>
    <p className="font-semibold text-brand-blue flex items-center justify-center gap-2 tabular-nums">
      <ScanLine size={17}/>Validité {Math.floor(remaining / 60)} min {String(remaining % 60).padStart(2,'0')} s
    </p>
    <p>Avec le même compte, vous accédez directement à cette consultation.</p>
    {offline && <p role="status">Vérification suspendue. Reconnexion en cours…</p>}
    {(['localhost','127.0.0.1','[::1]'].includes(location.hostname) || location.protocol !== 'https:') &&
      <p className="rounded-xl bg-amber-50 p-3 text-amber-950">Adresse locale de développement. Pour tester avec un téléphone, ouvrez Stelia sur les deux appareils à la même adresse HTTPS accessible par Wi-Fi.</p>}
  </div>;
}
