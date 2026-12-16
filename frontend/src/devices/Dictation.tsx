import { useState, type Ref } from 'react';
import { useLocation } from 'react-router-dom';
import { ArrowLeft, ChevronRight, Mic, Monitor, Smartphone } from 'lucide-react';
import { type RecorderHandle, RecorderPanel } from '../components/recorder/RecorderPanel';
import { AudioImport } from '../features/AudioImport';
import { useCapabilities } from '../features/capabilities';
import { getBrowserRecognitionFactory } from '../speech/recognition';
import { phoneDevice } from './pairing';
import { PhoneCode } from './PhoneCode';

interface Props {
  owner: string;
  consultationId: string;
  recorder: Ref<RecorderHandle>;
  busy: boolean;
  recording: boolean;
  ready: boolean;
  onFinalSegment: (text: string) => void;
  onActivityChange: (value: boolean) => void;
  onExpired: () => void;
}

export function Dictation({ owner, consultationId, recorder, busy, recording, ready, onFinalSegment, onActivityChange, onExpired }: Props) {
  const { speech, serverSpeech, localGemini } = useCapabilities();
  const location = useLocation();
  const [mobile] = useState(() => location.state?.phone === true || phoneDevice());
  const [mode, setMode] = useState<'choice'|'local'|'phone'>(mobile ? 'local' : 'choice');
  const [keyboard, setKeyboard] = useState(false);
  const props = { ref:recorder, onFinalSegment, onActivityChange, disabled:busy };
  const button = 'flex items-center gap-3 w-full rounded-2xl p-3 text-left bg-white/80 border border-blue-100 hover:border-blue-400 hover:shadow-sm transition';
  const icon = 'shrink-0 rounded-xl bg-blue-50 text-brand-blue p-2.5';

  if (localGemini) return speech && getBrowserRecognitionFactory()
    ? <RecorderPanel {...props}/>
    : <p className="text-sm text-slate-600">Utilisez le champ ci-dessous pour saisir vos observations fictives.</p>;

  if (mode === 'choice') return <div className="space-y-2.5 text-sm font-bold">
    <button type="button" disabled={busy} className={button} onClick={() => setMode('local')}>
      <span className={icon}><Monitor size={21}/></span>Dicter sur mon ordinateur<ChevronRight size={17} className="ml-auto shrink-0 text-brand-blue"/>
    </button>
    <button type="button" disabled={!ready} className={button} onClick={() => setMode('phone')}>
      <span className={icon}><Smartphone size={21}/></span>Dicter avec mon téléphone<ChevronRight size={17} className="ml-auto shrink-0 text-brand-blue"/>
    </button>
    {!ready && <p className="text-xs font-medium text-slate-600">La dictée par téléphone sera disponible après synchronisation.</p>}
  </div>;

  return <div className="space-y-3">
    {!mobile && <button type="button" className="contact" disabled={busy || recording} onClick={() => setMode('choice')}>
      <ArrowLeft size={16}/>Changer d’appareil
    </button>}
    {mode === 'phone' ? <PhoneCode owner={owner} consultationId={consultationId} onExpired={onExpired}/>
      : serverSpeech ? <AudioImport {...props}/>
      : speech && getBrowserRecognitionFactory() ? <RecorderPanel {...props} mobile={mobile}/>
      : mobile ? <div className="space-y-3">
        <button className="glass-action w-full" type="button" disabled={busy} onClick={() => {
          setKeyboard(true);
          const input = document.getElementById('consultation-transcript') as HTMLTextAreaElement | null;
          input?.focus();
          input?.setSelectionRange(input.value.length, input.value.length);
        }}><Mic size={19}/>Dicter</button>
        <p role="status" className="text-sm text-slate-600">{keyboard ? 'Touchez le micro du clavier pour dicter vos observations.' : 'Utilisez le micro de votre clavier si disponible. La dictée intégrée est indisponible.'} Le clavier peut transmettre le son à son fournisseur.</p>
      </div> : <p className="text-sm text-slate-600">La dictée intégrée est indisponible. Utilisez la dictée de votre système dans le champ ci-dessous ou choisissez le téléphone.</p>}
    {mobile && <p className="text-xs text-slate-600">Les observations sauvegardées se synchronisent automatiquement avec votre ordinateur.</p>}
  </div>;
}
