import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ScanLine } from 'lucide-react';
import { Dialog } from '../components/common/Dialog';
import { readPairingLink } from './pairing';

function Scanner({ close }: { close: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const [message, setMessage] = useState('Autorisez l’accès à l’appareil photo.');
  useEffect(() => {
    const preview = video.current!;
    let stream: MediaStream | undefined;
    let timer: number | undefined;
    let stopped = false;
    const stop = () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach(track => { track.onended = null; track.stop(); });
      stream = undefined;
      preview.srcObject = null;
    };
    const fail = () => {
      if (stopped) return;
      stop();
      setError('Caméra indisponible. Autorisez-la ou ouvrez le dossier depuis « Mes consultations ».');
    };
    const hide = () => { if (document.hidden) { stop(); close(); } };
    document.addEventListener('visibilitychange', hide);
    const start = async () => {
      const { default: decode } = await import('jsqr');
      if (stopped) return;
      const camera = await navigator.mediaDevices.getUserMedia({ audio:false, video:{ facingMode:{ ideal:'environment' } } });
      if (stopped) { camera.getTracks().forEach(track => track.stop()); return; }
      stream = camera;
      camera.getTracks().forEach(track => { track.onended = fail; });
      preview.srcObject = camera;
      await preview.play();
      if (stopped) return;
      setMessage('Cadrez le QR code affiché sur l’ordinateur.');
      // Decode locally. No image, URL or camera data is uploaded or stored.
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently:true });
      if (!ctx) return fail();
      const frame = () => {
        if (stopped) return;
        try {
          const { videoWidth:w, videoHeight:h } = preview;
          if (w && h) {
            const side = Math.min(w, h);
            const size = Math.min(640, side);
            canvas.width = canvas.height = size;
            ctx.drawImage(preview, (w-side)/2, (h-side)/2, side, side, 0, 0, size, size);
            const code = decode(ctx.getImageData(0,0,size,size).data, size, size, { inversionAttempts:'dontInvert' });
            if (code) {
              const token = readPairingLink(code.data);
              if (token) {
                stop();
                void navigate('/dicter#' + token);
                return;
              }
              setMessage('Ce QR code ne correspond pas à cette adresse Stelia. Vérifiez le site ouvert sur les deux appareils.');
            }
          }
          timer = window.setTimeout(frame, 180);
        } catch { fail(); }
      };
      frame();
    };
    void start().catch(fail);
    return () => { document.removeEventListener('visibilitychange', hide); stop(); };
  }, [navigate, close]);
  return <Dialog labelledBy="scan-title" onEscape={close}>
    <div className="space-y-4 text-center">
      <h2 id="scan-title" className="font-bold text-lg">Scanner un QR code</h2>
      <video ref={video} muted playsInline aria-label="Aperçu de la caméra" hidden={!!error}
        className="mx-auto w-full max-h-[45svh] aspect-square bg-slate-950 object-cover rounded-2xl"/>
      <p className="text-sm" role={error ? 'alert' : 'status'}>{error || message}</p>
      <button className="contact p-2" onClick={close} type="button">Fermer</button>
    </div>
  </Dialog>;
}

export function ScanCode() {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return <>
    <button className="contact min-h-11 justify-center" type="button" onClick={() => setOpen(true)}>
      <ScanLine size={20}/>Scanner un QR code
    </button>
    {open && <Scanner close={close}/>}
  </>;
}
