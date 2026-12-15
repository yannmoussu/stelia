import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Navbar } from '../components/layout/Navbar';
import { PageHeader } from '../components/layout/PageHeader';
import { ConsultationForm } from '../components/consultation/ConsultationForm';
import { consultationService } from '../services/consultationService';
import { ApiError } from '../services/http';
import { SessionRecovery } from '../auth/SessionRecovery';
import { useCapabilities } from '../features/capabilities';
import { measureConsultation } from '../features/measure';
import { useAuth } from '../auth/context';
import type { CreateConsultationInput } from '@stelia/contracts';

export function NewConsultation() {
  const navigate = useNavigate();
  const { session } = useAuth();
  const { ai, serverSpeech, speech, pilot } = useCapabilities();
  const [owner] = useState(() => session!.user);
  const [needsLogin, setNeedsLogin] = useState(false);
  const create = async (data: CreateConsultationInput) => {
    try {
      const consultation = await consultationService.createConsultation(data, owner.id);
      measureConsultation(owner.id, consultation.id, 'start');
      navigate(`/consultation/${consultation.id}`);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) setNeedsLogin(true);
      throw cause;
    }
  };
  return (
    <div className="min-h-screen flex flex-col print:hidden"><Navbar /><main className="flex-1 p-4 sm:p-6 md:p-10 max-w-4xl mx-auto w-full">
      <Link to="/app" className="inline-flex text-sm text-slate-600 hover:text-brand-blue mb-4">Retour aux consultations</Link>
      <PageHeader title="Nouvelle consultation" subtitle="Renseignez les informations du patient pour débuter la séance." />
      <div className="glass-panel p-4 sm:p-8">
        <p className="text-sm text-slate-600 pb-6">
          {pilot && <strong className="block text-blue-900 mb-1">Espace pilote · Utilisez uniquement des données fictives.</strong>}
          {serverSpeech ? 'Dictée et import WAV disponibles.' : speech ? 'Dictée selon votre navigateur.' : 'Saisie au clavier.'}{' '}
          {ai ? 'Vous pourrez générer une proposition ou rédiger manuellement.' : 'Rédaction manuelle du compte rendu.'}
        </p>
        <ConsultationForm onSubmit={create} />
      </div>
      {needsLogin && <SessionRecovery username={owner.username} onSuccess={() => setNeedsLogin(false)} />}
    </main></div>
  );
}
