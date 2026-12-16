import { ArrowRight, ArrowUpRight, Check, ChevronDown, Menu, Mic, Play, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCapabilities } from '../features/capabilities';
import { Brand } from './Brand';
import { Contacts } from './Contacts';
import { Demo, Wave } from './Demo';
import './home.css';

const faq = [
  ['Puis-je essayer Stelia sans créer de compte ?', 'Oui. La démonstration utilise un exemple fictif directement dans votre navigateur. Elle ne demande ni accès au micro ni inscription.'],
  ['Où vont mes données ?', 'Dans votre espace, les dossiers sont enregistrés sur le serveur de votre instance. La transcription et la rédaction assistée peuvent transmettre le son ou le texte au prestataire configuré. Pendant le pilote, utilisez uniquement des cas fictifs.'],
  ['Est-ce que je garde la main sur le compte rendu ?', 'Oui. Vous pouvez modifier la transcription, corriger la proposition ou rédiger manuellement. Vous décidez quand valider le document. Une modification ultérieure crée une nouvelle version.'],
  ['Comment récupérer un bilan ?', 'Dans la consultation, ouvrez le compte rendu validé. Téléchargez le PDF sur votre téléphone ou votre ordinateur, copiez le texte ou imprimez-le.'],
  ['Que se passe-t-il si j’atteins une limite ?', 'Le service concerné se met en pause jusqu’au renouvellement du quota. Vous pouvez toujours consulter vos dossiers, rédiger manuellement et exporter les bilans validés.'],
];

function Header() {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  return <header className="home-header liquid"
    onBlur={event=>{if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);}}
    onKeyDown={event=>{if(event.key==='Escape' && open){setOpen(false); toggle.current?.focus();}}}>
    <Brand/>
    <button className="menu-toggle" ref={toggle} onClick={()=>setOpen(!open)} aria-controls="home-links" aria-expanded={open} aria-label="Menu">{open ? <X/> : <Menu/>}</button>
    <nav aria-label="Navigation principale" id="home-links" data-open={open} onClick={() => setOpen(false)}>
      <a href="#demo">Fonctionnement</a><a href="#tarifs">Tarifs</a><a href="#questions">FAQ</a><Link to="/aide">Aide</Link>
    </nav>
    <Link className="nav-login" to="/login">Se connecter <ArrowUpRight size={17}/></Link>
  </header>;
}

function Price() {
  const { priceCents, monthlyMinutes, monthlyGenerations, billing, registration, serverSpeech, ai } = useCapabilities();
  const price = (priceCents/100).toLocaleString('fr-FR',{minimumFractionDigits:2});
  const benefits = [
    monthlyMinutes && (!billing || serverSpeech) ? monthlyMinutes+' minutes de transcription' : null,
    monthlyGenerations && (!billing || ai) ? monthlyGenerations+' propositions de compte rendu' : null,
    'Saisie manuelle et export des bilans',
  ].filter(Boolean);
  return <section id="tarifs" className="price-section">
    <div className="section-wrap price-grid">
      <div><p className="kicker">Tarifs</p><h2>Un abonnement.<br/>Des limites claires.</h2>
        <p>Un forfait mensuel par praticien, sans dépassement facturé automatiquement.</p>
      </div>
      <div className="liquid price-card">
        <h3>Stelia {billing ? 'Pro' : '· Tarif pilote envisagé'}</h3>
        <p><strong>{price} €</strong> TTC / mois</p>
        <ul>{benefits.map(b => <li key={b}><Check size={17}/>{b}</li>)}</ul>
        <p className="text-sm text-slate-600">Dictée et IA selon les services activés sur votre espace. {billing ? 'Gestion de l’abonnement depuis votre compte.' : 'Paiement en ligne indisponible.'}</p>
        <Link className="glass-action" to={registration?'/register':'/account'}>{registration?'Créer mon espace':'Accéder à mon compte'}<ArrowRight size={17}/></Link>
      </div>
    </div>
  </section>;
}

export default function Home() {
  const { registration, pilot, ai } = useCapabilities();
  return <div className="home">
    <a className="skip" href="#contenu">Aller au contenu</a>
    <Header/>
    <main id="contenu">
      <section className="hero">
        <div className="hero-art"><img fetchPriority="high" src="/optique.webp" width="1672" height="941" alt=""/>
          <a className="sample liquid" href="#demo" aria-label="Voir la simulation de dictée"><span><Mic size={23}/></span><Wave/><span>00:12</span></a>
        </div>
        <div className="hero-copy">
          <p className="eyebrow"><span/>{pilot && !ai ? 'Espace pilote pour orthoptistes' : 'Assistant IA pour orthoptistes'}</p>
          <h1>Vos bilans<br/>orthoptiques,<br/><em>à voix haute.</em></h1>
          <p className="intro">{pilot && !ai
            ? 'Dictez un cas fictif sur votre téléphone ou votre ordinateur. Relisez vos observations, rédigez votre bilan et téléchargez le PDF.'
            : 'Dictez vos observations. Stelia les organise en un compte rendu structuré, prêt à relire et à partager.'}</p>
          <div className="hero-cta">
            <a className="glass-action" href="#demo"><Play size={16} fill="currentColor"/>Voir la démo</a>
            {registration ? <Link className="liquid" to="/register">Créer mon espace <ArrowUpRight size={18}/></Link> :
              <a className="liquid" href="#tarifs">Voir les tarifs <ArrowRight size={18}/></a>}
          </div>
        </div>
      </section>
      <Demo/>
      <Price/>
      <section id="questions" className="section-wrap faq">
        <p className="kicker">FAQ</p><h2>Questions fréquentes.</h2>
        {faq.map(([title,text])=><details key={title}><summary>{title}<ChevronDown size={20}/></summary><p>{text}</p></details>)}
        <Link className="contact" to="/aide">Consulter l’aide <ArrowRight size={17}/></Link>
      </section>
    </main>
    <footer><div className="section-wrap"><Brand/><Contacts/><Link to="/aide">Assistance</Link><Link to="/login">Connexion</Link></div></footer>
  </div>;
}
