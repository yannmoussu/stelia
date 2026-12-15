import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, CircleCheck, CreditCard, FileText, Mic, RefreshCw } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/context';
import { Navbar } from '../components/layout/Navbar';
import { measure } from '../features/measure';
import { SupportRequests } from '../public/SupportRequests';
import { ApiError } from '../services/http';
import { stripeSession, useBilling, type Billing, type BillingAction } from './billing';

const date = (value: string) => new Date(value).toLocaleDateString('fr-FR', { dateStyle: 'long' });
const euros = (cents: number) => (cents / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });

function Quota({ audio, usage, available, exhausted }: {
  audio?: boolean;
  usage: Billing['minutes'];
  available: boolean;
  exhausted: boolean;
}) {
  const Icon = audio ? Mic : FileText;
  const label = audio ? 'Transcription' : 'Propositions de compte rendu';
  const unit = audio ? ' min' : '';
  return <div>
    <div className="flex items-center justify-between flex-wrap gap-2 text-sm">
      <span className="inline-flex items-center gap-2 font-semibold text-slate-800">
        <Icon size={17} className="text-brand-blue" aria-hidden="true" />{label}
      </span>
      <span className="tabular-nums text-slate-600">{usage.used} / {usage.limit}{unit}</span>
    </div>
    <div role="progressbar" className="mt-3 h-2 w-full rounded-full bg-blue-100"
      aria-label={label} aria-valuetext={usage.used + ' sur ' + usage.limit + unit}
      aria-valuenow={Math.min(usage.used, usage.limit)} aria-valuemax={usage.limit}>
      <div className="h-full rounded-full bg-linear-to-r from-sky-400 to-brand-blue"
        style={{ width: Math.min(100, usage.used * 100 / (usage.limit || 1)) + '%' }} />
    </div>
    {!available || !usage.limit
      ? <p className="mt-1.5 text-xs text-slate-600">Service désactivé sur cet espace.</p>
      : exhausted ? <p className="mt-1.5 text-xs text-amber-800">Quota atteint pour cette période.</p>
      : usage.used >= 0.8 * usage.limit && <p className="mt-1.5 text-xs text-amber-800">Vous approchez de la limite mensuelle.{audio && ' Les minutes affichées sont arrondies au supérieur.'}</p>}
  </div>;
}

function Subscription({ bill }: { bill: Billing }) {
  const { session, locked } = useAuth();
  const userId = session!.user.id;
  const { services, loading, refresh } = useBilling();
  const [params, setParams] = useSearchParams();
  const [busy, setBusy] = useState<BillingAction | null>(null);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  const active = bill.status === 'active';
  const stripe = bill.mode === 'stripe';
  const awaitingPayment = stripe && params.get('checkout') === 'success' && !active;
  const title = stripe ? 'Stelia Pro' : bill.mode === 'pilot' ? 'Accès pilote' : 'Saisie manuelle';
  const status = bill.cancelAtPeriodEnd ? 'Fin programmée' : {
    active: 'Actif', past_due: 'Paiement à vérifier', inactive: 'Sans abonnement', canceled: 'Résilié',
  }[bill.status];
  useEffect(() => () => {
    pending.current?.abort();
    pending.current = null;
  }, [locked]);

  const open = async (action: BillingAction) => {
    if (pending.current || locked) return;
    const controller = new AbortController();
    pending.current = controller;
    setError('');
    setBusy(action);
    if (action === 'checkout') measure(userId, 'checkout');
    try {
      const { url } = await stripeSession(action, userId, controller.signal);
      if (!controller.signal.aborted) window.location.assign(url);
    } catch (cause) {
      if (controller.signal.aborted) return;
      pending.current = null;
      setBusy(null);
      if (cause instanceof ApiError && cause.status === 401) window.dispatchEvent(new Event('stelia:account-changed'));
      if (cause instanceof ApiError && cause.code === 'SUBSCRIPTION_EXISTS') refresh();
      setError(cause instanceof ApiError && cause.code !== 'INVALID_RESPONSE' && cause.status >= 400
        ? cause.message : 'Impossible d’ouvrir Stripe. Réessayez dans quelques instants.');
    } finally {
      if (controller.signal.aborted) setBusy(null);
    }
  };

  return <div className="grid gap-5 md:grid-cols-2">
    <section className="glass-panel p-6 sm:p-7 space-y-4" aria-labelledby="plan">
      <div className="flex items-center gap-3 justify-between flex-wrap">
        <h2 className="text-xl font-bold tracking-tight" id="plan">{title}</h2>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 text-blue-800 px-3 py-1 text-xs font-semibold">
          {active && <CircleCheck size={14} aria-hidden="true" />}{status}
        </span>
      </div>
      {stripe && services.billing && <p className="text-sm text-slate-600">
        <strong className="mr-1 text-3xl text-slate-900 tracking-tight">{euros(services.priceCents)}</strong> TTC par mois
      </p>}
      <div className="space-y-2 text-sm text-slate-600 leading-relaxed">
        {!stripe && <p>{bill.mode === 'pilot' ? 'Cet espace pilote fonctionne sans prélèvement.' : 'Le paiement en ligne est désactivé sur cet espace.'}</p>}
        {bill.testMode && <p className="text-blue-800 font-medium">Stripe en mode test. Aucun prélèvement réel.</p>}
        {active && bill.renewsAt && <p>{bill.cancelAtPeriodEnd ? 'Accès jusqu’au ' : 'Prochain renouvellement le '}{date(bill.renewsAt)}.</p>}
        {stripe && !services.billing && <p>Tarif indisponible. Rechargez la page pour réessayer.</p>}
        {stripe && !bill.canCheckout && (bill.status === 'inactive' || bill.status === 'canceled') &&
          <p>Les nouvelles souscriptions sont suspendues sur cet espace.</p>}
        {stripe && bill.status === 'past_due' && <p>Vérifiez votre abonnement dans le portail de facturation pour reprendre la dictée et la rédaction assistée.</p>}
        {stripe && params.get('checkout') === 'cancel' && !active && <p role="status">Vous avez quitté le paiement avant sa confirmation.</p>}
        {awaitingPayment && <p role="status">{loading ? 'Vérification de l’abonnement auprès du serveur…' :
          'Activation en attente. Actualisez le statut avant de relancer le paiement.'}</p>}
        {awaitingPayment && !loading && <button type="button" className="text-brand-blue font-semibold"
          onClick={() => setParams({}, { replace: true })}>Revenir aux options d’abonnement</button>}
        {!active && <p>La saisie manuelle et l’export des comptes rendus validés restent disponibles.</p>}
      </div>
      {stripe && <div className="flex flex-wrap gap-4">
        {services.billing && bill.canCheckout && !awaitingPayment &&
          <button type="button" className="glass-action justify-center" disabled={!!busy || loading}
            onClick={() => void open('checkout')}>
            <CreditCard size={17} aria-hidden="true" />
            {busy === 'checkout' ? 'Ouverture…' : bill.testMode ? 'Simuler l’abonnement' : 'S’abonner avec Stripe'}
          </button>}
        {bill.canManage && <button type="button" className="text-sm text-brand-blue font-semibold inline-flex items-center gap-1.5"
          disabled={!!busy} onClick={() => void open('portal')}>
          {busy === 'portal' ? 'Ouverture…' : 'Gérer mon abonnement'} <ArrowUpRight size={16} aria-hidden="true" />
        </button>}
      </div>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </section>
    <section className="glass-panel p-6 sm:p-7 space-y-6" aria-labelledby="usage">
      <h2 className="text-xl font-bold tracking-tight" id="usage">Consommation mensuelle</h2>
      <Quota audio usage={bill.minutes} available={services.serverSpeech} exhausted={active && !bill.canTranscribe} />
      <Quota usage={bill.generations} available={services.ai} exhausted={active && !bill.canGenerate} />
      <p className="text-sm text-slate-600">
        {active && !bill.cancelAtPeriodEnd && <>Prochaine remise à zéro le {date(bill.resetsAt)}. </>}
        Aucun dépassement facturé automatiquement.
      </p>
    </section>
  </div>;
}

export function Account() {
  const { session, locked } = useAuth();
  const { bill, loading, error, refresh } = useBilling();
  return <div className="min-h-screen">
    <Navbar />
    <main className="max-w-5xl mx-auto px-4 sm:px-6 md:px-10 py-8 space-y-7">
      <header className="flex flex-wrap gap-4 items-center justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">Mon compte</h1>
          <p className="mt-1 text-sm text-slate-600 break-all">{session!.user.username}</p>
        </div>
        <button type="button" className="inline-flex items-center text-sm font-semibold text-brand-blue py-2 gap-2"
          disabled={loading} onClick={refresh}>
          <RefreshCw size={16} aria-hidden="true" className={loading ? 'motion-safe:animate-spin' : ''} />
          Actualiser le statut
        </button>
      </header>
      {loading && !bill && <p role="status">Vérification des droits…</p>}
      {error && <p role="alert" className="text-red-700 text-sm">{error}</p>}
      {bill && !locked && <Subscription key={session!.user.id + bill.status} bill={bill} />}
      <SupportRequests />
    </main>
  </div>;
}
