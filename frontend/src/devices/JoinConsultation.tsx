import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/context';
import { errorMessage } from '../services/http';
import { IdentityCard } from '../pages/IdentityCard';
import { pairing, readPairingLink } from './pairing';

export default function JoinConsultation() {
  const { session, locked } = useAuth();
  const owner = session!.user.id;
  const { hash } = useLocation();
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const token = readPairingLink(window.location.origin + '/dicter' + hash);
  useEffect(() => {
    if (locked || !token) return;
    const controller = new AbortController();
    const { signal } = controller;
    // A single-use claim must survive StrictMode's setup/cleanup cycle.
    queueMicrotask(async () => {
      if (signal.aborted) return;
      try {
        const { consultationId } = await pairing.claim(owner, token, signal);
        if (!signal.aborted) void navigate('/consultation/' + consultationId, { replace:true, state:{ phone:true } });
      } catch (e) { if (!signal.aborted) setError(errorMessage(e)); }
    });
    return () => controller.abort();
  }, [owner, locked, navigate, token]);
  return <IdentityCard title="Dictée sur téléphone">
    {error || !token ? <>
      <p role="alert">{error || 'Le lien de dictée est incomplet. Scannez le QR code depuis Stelia.'}</p>
      <Link to="/app" replace className="glass-action">Mes consultations</Link>
      <Link to="/logout" replace className="contact block">Changer de compte</Link>
    </> : <p role="status">Ouverture de la consultation…</p>}
  </IdentityCard>;
}
