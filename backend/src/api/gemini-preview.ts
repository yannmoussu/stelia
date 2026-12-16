import { randomBytes, randomUUID } from 'node:crypto';
import { hashPassword } from '../auth/password.js';
import { readSecret } from '../auth/read-secret.js';
import { registerOperations } from '../operations/routes.js';
import { GeminiAIService } from '../services/gemini.service.js';
import { createApp } from './app.js';
import { frontendRoutes } from './frontend.js';
import { startupMessage } from '../config/env.js';

const host = '127.0.0.1';
const port = 4189;
const origin = 'http://' + host + ':' + port;

async function start() {
  if (process.env.NODE_ENV === 'production' || process.env.RAILWAY_PROJECT_ID) {
    throw new Error('Cet essai de développement est uniquement disponible sur le poste local.');
  }
  console.log('Essai local Gemini · Utilisez exclusivement des cas fictifs et une clé sans facturation.');
  console.log('Le texte des observations sera envoyé à Google uniquement à votre demande.');
  const key = await readSecret('Clé Google AI Studio (saisie masquée, puis Entrée)');
  const aiService = new GeminiAIService(key);
  const user = { id: randomUUID(), username: 'demo' };
  const password = randomBytes(12).toString('base64url');
  const publicFeatures = { speech: true, serverSpeech: false, ai: true, priceCents: 1990, localGemini: true as const };
  const app = await createApp({
    users: [{ ...user, passwordHash: await hashPassword(password) }],
    allowedOrigins: [origin], databasePath: ':memory:', pilotMode: true, registrationOpen: false,
    aiService, publicFeatures, monthlyMinutes: 0,
    registerExtras: async (api, ctx) => {
      registerOperations(api, ctx, { metrics: false, publicFeatures });
      await api.register(frontendRoutes);
      await ctx.consultations.create(user.id, {
        patient: { nom: 'Exemple fictif', prenom: null, date_naissance: null },
        consultationDate: new Date().toISOString().slice(0, 10),
        consultationType: 'assessment', notes: '',
        transcript: 'De loin avec correction, œil droit 7/10, œil gauche 5/10. Pas de diplopie. PPC à 8 cm.',
      });
    },
  });
  try {
    await app.listen({ host, port });
    process.once('SIGINT', () => void app.close());
    process.once('SIGTERM', () => void app.close());
    console.log(origin + '/app');
    console.log('Identifiant demo · Mot de passe temporaire ' + password);
    console.log('Ouvrez « Exemple fictif » puis « Générer une proposition ».');
    console.log('Ctrl+C termine la session et efface les brouillons de cet essai.');
  } catch (error) {
    await app.close();
    throw error;
  }
}

start().catch((error: unknown) => {
  const hint = error instanceof Error && /^(Clé Gemini|La saisie|Saisie annulée|Cet essai)/.test(error.message)
    ? error.message : startupMessage(error);
  process.stderr.write('Essai indisponible. ' + hint + '\n');
  process.exitCode = 1;
});
