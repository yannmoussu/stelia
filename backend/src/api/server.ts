import { registerAudio } from '../operations/audio.js';
import { registerOperations } from '../operations/routes.js';
import { createApp } from './app.js';
import { frontendRoutes } from './frontend.js';
import { readRailwayPilot } from '../config/railway.js';
import { readConfig, startupMessage } from '../config/env.js';
import { DisabledAIService, HttpAIService } from '../services/ai.service.js';

async function bootstrap() {
  const hosted = process.argv.includes('--railway-pilot');
  const config = hosted ? readRailwayPilot(process.env) : readConfig(process.env, process.argv.includes('--local-dev'));
  const aiService = config.aiEndpoint && config.aiToken && config.aiModel
    ? new HttpAIService(config.aiEndpoint, config.aiToken, config.aiModel, config.aiTimeoutMs)
    : new DisabledAIService();
  const app = await createApp({
    users: config.users, databasePath: config.databasePath,
    allowedOrigins: config.origins, secureCookies: config.secureCookies,
    aiService, logger: true,
    stripe: config.stripe, registrationOpen: config.registrationOpen, pilotMode: config.pilotMode,
    publicFeatures: config.publicFeatures,
    monthlyGenerations: config.monthlyGenerations, monthlyMinutes: config.monthlyMinutes,
    registerExtras: async (api, ctx) => {
      if (hosted) await api.register(frontendRoutes);
      registerOperations(api, ctx, config);
      await registerAudio(api, ctx.auth, ctx.budget, config.transcription);
    },
  });
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    await app.close();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  try {
    await app.listen({ port: config.port, host: config.host });
  } catch (error) {
    await app.close();
    throw error;
  }
}

bootstrap().catch((error: unknown) => {
  // Keep startup failures useful without exposing credentials or arbitrary env values.
  process.stderr.write('Démarrage impossible. ' + startupMessage(error) + '\n');
  process.exitCode = 1;
});
