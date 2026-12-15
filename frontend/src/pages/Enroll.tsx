import { useState, useEffect, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { UserSchema } from '@stelia/contracts';
import { z } from 'zod';
import { useAuth } from '../auth/context';
import { useCapabilities } from '../features/capabilities';
import { errorMessage, request } from '../services/http';
import { IdentityCard } from './IdentityCard';

const credentials = z.object({ user: UserSchema, recoveryCode: z.string().min(1) });
export default function Enroll({ recover = false }: { recover?: boolean }) {
  const { session } = useAuth();
  const { registration } = useCapabilities();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!code) return;
    const dismiss = () => window.location.replace('/app');
    const timer = window.setTimeout(dismiss, 300_000);
    const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('stelia-auth');
    channel?.addEventListener('message', dismiss);
    return () => { window.clearTimeout(timer); channel?.close(); };
  }, [code]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    if (fields.get('password') !== fields.get('repeat')) { setError('Les deux mots de passe doivent être identiques.'); return; }
    fields.delete('repeat');
    setError(''); setBusy(true);
    try {
      const result = await request(recover ? '/auth/recover' : '/auth/register', credentials, {
        method: 'POST', body: JSON.stringify(Object.fromEntries(fields)),
      });
      form.reset();
      setCode(result.recoveryCode);
      if (typeof BroadcastChannel !== 'undefined') {
        const channel = new BroadcastChannel('stelia-auth');
        channel.postMessage('changed'); channel.close();
      }
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }
  if (session) return <Navigate to="/app" replace />;
  if (code) return <IdentityCard title="Code de récupération">
    <p>Gardez ce code dans votre gestionnaire de mots de passe. Il permet de retrouver votre compte. Il s’affiche une seule fois, pendant cinq minutes.</p>
    <code className="block p-3 break-all rounded-xl bg-white select-all">{code}</code>
    <button className="contact" onClick={async () => {
      try { await navigator.clipboard.writeText(code); setCopied(true); setError(''); }
      catch { setError('Sélectionnez le code et copiez-le manuellement.'); }
    }}>{copied ? 'Code copié' : 'Copier le code'}</button>
    {error && <p role="alert">{error}</p>}
    <button className="glass-action w-full" onClick={() => window.location.replace('/app')}>J’ai sauvegardé mon code</button>
  </IdentityCard>;
  return <IdentityCard title={recover ? 'Récupérer mon compte' : 'Créer mon espace'}>
    {recover && <p className="text-sm">Votre code sera remplacé. Pour un compte fourni par votre établissement, contactez l’administrateur.</p>}
    {recover || registration ? <form className="account-form" onSubmit={event => void submit(event)}>
      <label>Identifiant<input name="username" required maxLength={120} autoComplete="username"/></label>
      {recover && <label>Code de récupération<input name="recoveryCode" required type="password" maxLength={128} autoComplete="off"/></label>}
      <label>{recover ? 'Nouveau mot de passe' : 'Mot de passe'} · 12 caractères minimum<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={1024} required/></label>
      <label>Confirmez le mot de passe<input name="repeat" type="password" autoComplete="new-password" minLength={12} maxLength={1024} required/></label>
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <button className="glass-action" disabled={busy}>{busy ? 'En cours…' : recover ? 'Changer mon mot de passe' : 'Créer mon compte'}</button>
    </form> : <p>L’inscription est indisponible sur cet espace.</p>}
    <Link to="/login" className="contact">Retour à la connexion</Link>
  </IdentityCard>;
}
