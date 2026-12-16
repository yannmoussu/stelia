import { useEffect, useState } from 'react';
import { ArrowRight, ArrowUpRight, CircleHelp } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Brand } from './Brand';
import { Contacts } from './Contacts';
import { classify, labels, topicSchema } from './topics';
import { rateGuide, serviceStatus } from '../features/measure';

type Intent = ReturnType<typeof classify>;
const guides: Record<Intent,string> = {
  clinical: 'L’assistance ne traite pas de questions cliniques. Adressez-vous à un professionnel de santé habilité. Aucun contenu de cette question ne sera transmis.',
  incident: 'Cessez de saisir des informations sur le poste concerné, verrouillez la session et prévenez le responsable de votre établissement. Signalez l’incident depuis un appareil de confiance, sans joindre de donnée patient.',
  billing: 'Dans « Mon compte », vérifiez les quotas et la date de renouvellement. Le portail de facturation permet de gérer votre abonnement lorsqu’il est activé. Pour une contestation de prélèvement, adressez une demande à l’équipe.',
  export: 'Ouvrez une consultation, puis validez le compte rendu après relecture. Sur votre ordinateur ou téléphone, choisissez « Télécharger le PDF » dans la version validée. Vous pouvez aussi copier le texte ou l’imprimer.',
  account: 'Utilisez votre identifiant et le code de récupération remis à l’inscription pour changer de mot de passe. Si votre compte a été créé par votre établissement, contactez son administrateur.',
  speech: 'Vérifiez les services actifs et vos quotas dans « Mon compte ». Dans la consultation sur ordinateur, choisissez « Dicter avec mon téléphone ». Sur le téléphone connecté au même compte, ouvrez « Mes consultations », puis « Scanner un QR code ». Touchez « Dicter ». Si vous ouvrez directement le dossier sur le téléphone, la synchronisation fonctionne aussi sans QR code. Seuls les mots confirmés et sauvegardés apparaissent sur l’autre appareil.',
  other: 'Je peux vous guider sur les sujets proposés ci-dessus. Pour une autre question technique, sélectionnez un motif dans votre compte et adressez une demande à l’équipe.',
};
export default function Help() {
  const [status, setStatus] = useState('Vérification du service…');
  const [intent, setIntent] = useState<Intent | null>(null);
  const [feedback, setFeedback] = useState<boolean | null>(null);
  useEffect(() => {
    let current = true;
    serviceStatus().then(result => { if(current) setStatus(result.available ? 'Serveur accessible' : 'Serveur indisponible'); })
      .catch(() => { if(current) setStatus('Connexion au serveur indisponible. Les guides restent consultables.'); });
    return () => { current = false; };
  }, []);
  const answer = (value: Intent) => { setIntent(value); setFeedback(null); };
  return <div className="frost-page pb-16">
    <header className="flex justify-between max-w-5xl mx-auto p-5"><Brand/><Link className="contact" to="/account">Mon compte <ArrowUpRight size={17}/></Link></header>
    <main className="max-w-3xl mx-auto px-4 pt-10">
      <h1 className="text-4xl font-bold tracking-tight">Comment vous aider ?</h1>
      <p className="mt-3 text-slate-600 text-sm" role="status">{status}</p>
      <div className="glass-panel p-5 sm:p-8 mt-6 space-y-5">
        <h2 className="flex items-center gap-2 font-bold text-xl"><CircleHelp className="text-brand-blue"/>Assistant Stelia</h2>
        <p>Choisissez un sujet ou cherchez un guide. La recherche reste sur votre appareil. Ne saisissez aucune information médicale ou personnelle.</p>
        <div className="flex flex-wrap gap-2">{topicSchema.options.map(topic =>
          <button key={topic} aria-pressed={intent===topic} onClick={() => answer(topic)} className="px-4 py-2 rounded-full bg-blue-50 text-brand-blue-dark font-semibold text-sm aria-pressed:bg-brand-blue aria-pressed:text-white">{labels[topic]}</button>)}</div>
        <form className="flex flex-wrap gap-2" onSubmit={event => {
          event.preventDefault();
          answer(classify(String(new FormData(event.currentTarget).get('query'))));
          event.currentTarget.reset();
        }}>
          <input name="query" maxLength={250} required autoComplete="off" spellCheck={false} aria-label="Votre question" className="p-3 grow min-w-0 w-48" placeholder="Comment imprimer un bilan ?"/>
          <button className="glass-action">Rechercher <ArrowRight size={16}/></button>
        </form>
        <div aria-live="polite">
          {intent && <div className="space-y-4">
            <p className="border-l-2 border-blue-500 pl-4">{guides[intent]}</p>
            {intent === 'account' && <Link to="/recover" className="contact">Récupérer mon compte</Link>}
            {intent !== 'clinical' && <div className="flex flex-wrap gap-4">
              <Link to={'/account?topic='+intent} className="contact">Contacter l’équipe <ArrowRight size={16}/></Link>
              {feedback === null && <div className="text-sm text-slate-600 flex flex-wrap gap-3">
                Ce guide vous a-t-il aidé ?
                <button className="underline" onClick={() => {setFeedback(true); rateGuide(true);}}>Oui</button>
                <button className="underline" onClick={() => {setFeedback(false); rateGuide(false);}}>Non</button>
              </div>}
            </div>}
            {feedback !== null && <p>{feedback ? 'Merci. Vous pouvez revenir à votre espace.' : 'Pour un suivi, utilisez « Contacter l’équipe ». Vous pourrez confirmer le motif depuis votre compte.'}</p>}
          </div>}
        </div>
      </div>
      <details className="glass-panel p-5 sm:p-8 mt-5">
        <summary className="font-bold">Installer Stelia sur mon téléphone</summary>
        <div className="mt-4 text-slate-700 space-y-3">
          <p>Ouvrez Stelia depuis votre téléphone à la même adresse HTTPS que sur l’ordinateur.</p>
          <p>Sur iPhone, dans Safari, touchez Partager puis « Sur l’écran d’accueil ». Sur Android, ouvrez le menu du navigateur et choisissez « Installer l’application » ou « Ajouter à l’écran d’accueil ».</p>
          <p>Ouvrez l’icône Stelia et connectez-vous au même compte. Utilisez le scanner intégré pour garder cette session. Une connexion au serveur est nécessaire.</p>
        </div>
      </details>
      <div className="flex flex-wrap gap-5 py-5"><Contacts/><Link to="/app" className="contact">Accéder à mes consultations</Link></div>
    </main>
  </div>;
}
