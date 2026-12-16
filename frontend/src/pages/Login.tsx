import { useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { IdentityCard } from './IdentityCard';
import { useCapabilities } from '../features/capabilities';
import { useAuth } from '../auth/context';
import { errorMessage } from '../services/http';

export function LoginForm({ onSuccess, requiredUsername }: { onSuccess?: () => void; requiredUsername?: string }) {
  const { login } = useAuth();
  const [username, setUsername] = useState(requiredUsername || '');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submitting = useRef(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setPending(true);
    setError(null);
    try { await login(requiredUsername || username.trim(), password); setPassword(''); onSuccess?.(); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { submitting.current = false; setPending(false); }
  };
  return (
    <form onSubmit={(event) => { void submit(event); }} className="flex flex-col gap-4">
      <label htmlFor="login-username" className="text-sm font-medium">Identifiant</label>
      <input id="login-username" autoComplete="username" required readOnly={Boolean(requiredUsername)} value={requiredUsername || username} onChange={(event) => { if (!requiredUsername) setUsername(event.target.value); }} className="border rounded-md px-3 py-2" disabled={pending} />
      <label htmlFor="login-password" className="text-sm font-medium">Mot de passe</label>
      <input id="login-password" data-dialog-initial-focus autoComplete="current-password" type="password" required value={password} onChange={(event) => setPassword(event.target.value)} className="border rounded-md px-3 py-2" disabled={pending} />
      {error && <p role="alert" className="text-red-600 text-sm">{error}</p>}
      <button type="submit" disabled={pending || !username.trim() || !password} className="glass-action">{pending ? 'Connexion…' : 'Se connecter'}</button>
    </form>
  );
}


export function Login() {
  const { session } = useAuth();
  const { registration, pilot, localGemini } = useCapabilities();
  const { state } = useLocation();
  const from = typeof state?.from === 'string' && /^\/(?:dicter#[a-zA-Z0-9_-]{43}|app|account(?:\?[^#]*)?|consultation\/(?:new|[\da-f-]+))$/i.test(state.from) ? state.from : '/app';
  if (session) return <Navigate to={from} replace />;
  return <IdentityCard title="Connexion à Stelia">
    {from.startsWith('/dicter#') && <p className="text-sm text-slate-600">Connectez-vous avec le compte utilisé sur l’ordinateur pour ouvrir la consultation.</p>}
    {pilot && <p className="rounded-xl bg-blue-50 px-4 py-3 text-sm text-blue-950">
      {localGemini ? 'Essai Gemini sur ce Mac. Utilisez le mot de passe temporaire du terminal et uniquement des cas fictifs.' : 'Espace d’essai · Utilisez uniquement des cas fictifs.'}
    </p>}
    <LoginForm />
    <div className="flex flex-wrap gap-3 justify-between">
      {!localGemini && <Link to="/recover" className="contact">Mot de passe oublié ?</Link>}
      {registration && <Link to="/register" className="contact">Créer un compte</Link>}
    </div>
  </IdentityCard>;
}
