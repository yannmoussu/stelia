import { useState } from 'react';
import { ArrowRight, Check, FileCheck2, Mic, PencilLine, RotateCcw } from 'lucide-react';

const heights = [4,9,16,10,19,32,15,11,26,38,25,11,17,28,21,9,7,13,22,32,22,8,15,27,42,30,18,8,13,23,17,9,5];
export function Wave() {
  return <span className="wave" aria-hidden="true">{heights.map((height,i) =>
    <i key={i} style={{ height, animationDelay: -i*.17+'s' }} />)}</span>;
}

const steps = [
  { icon: Mic, title: 'Dictez vos observations', text: 'Retrouvez vos mots dans une transcription que vous pouvez modifier.' },
  { icon: PencilLine, title: 'Relisez la proposition', text: 'Comparez les mesures au texte dicté. Ici, corrigez la valeur de l’œil droit.' },
  { icon: FileCheck2, title: 'Validez votre bilan', text: 'Après validation, copiez le compte rendu ou imprimez-le depuis votre espace.' },
];
export function Demo() {
  const [step, setStep] = useState(0);
  const [corrected, setCorrected] = useState(false);
  return <section id="demo" className="section-wrap demo-section">
    <p className="kicker">Fonctionnement</p>
    <h2>De la voix au bilan.</h2>
    <div className="demo-grid">
      <ol className="steps">
        {steps.map(({ icon: Icon, title, text }, i) => <li key={title}>
          <button type="button" onClick={() => setStep(i)} aria-current={step === i ? 'step' : undefined}>
            <span className="step-icon"><Icon size={21}/></span>
            <span><strong>{title}</strong><span>{text}</span></span>
          </button>
        </li>)}
      </ol>
      <div className="demo-stage">
        <div className="glass-panel demo-card">
          <div className="flex items-center justify-between gap-2 text-sm text-slate-600"><span>Simulation · Cas fictif</span><span>0{step+1} / 03</span></div>
          <div aria-live="polite">
            {step === 0 && <div className="demo-wave"><Mic size={22} /><Wave/></div>}
            {step === 2 && <h3>{corrected ? 'Bilan validé' : 'Aperçu avant validation'}</h3>}
            {step !== 2 && <blockquote>« Acuité visuelle de loin avec correction, neuf dixièmes à droite et dix dixièmes à gauche. »</blockquote>}
            {step > 0 && <>
              <p className="font-semibold text-sm mb-3">Acuité visuelle de loin avec correction</p>
              <dl className="grid grid-cols-2 gap-3">
                <div><dt>Œil droit</dt><dd>{corrected ? '9' : '8'}/10</dd></div>
                <div><dt>Œil gauche</dt><dd>10/10</dd></div>
              </dl>
              {!corrected && <p className="text-sm mt-4 text-amber-900">Une mesure diffère de la dictée. Vérifiez l’œil droit.</p>}
            </>}
          </div>
          <div className="flex items-center flex-wrap gap-3 mt-6">
            {step === 0 ? <button className="glass-action" onClick={() => setStep(1)}>Structurer le bilan <ArrowRight size={17}/></button>
              : !corrected ? <button className="glass-action" onClick={() => {setCorrected(true); setStep(1);}}>Corriger à 9/10 <PencilLine size={16}/></button>
              : step === 1 ? <button className="glass-action" onClick={() => setStep(2)}>Valider l’exemple <Check size={17}/></button>
              : <button className="glass-action" onClick={() => {setStep(0); setCorrected(false);}}>Recommencer <RotateCcw size={16}/></button>}
          </div>
        </div>
      </div>
    </div>
  </section>;
}
