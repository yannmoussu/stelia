import Fastify, { type FastifyInstance } from 'fastify';
import { LoginSchema, RegisterSchema, RecoverSchema, type Capabilities } from '@stelia/contracts';
import { z } from 'zod';
import type Stripe from 'stripe';
import { ConfigurationError } from '../config/env.js';
import { Accounts } from '../auth/accounts.js';
import { registerBilling } from '../billing/routes.js';
import { StripeSubscriptions, type StripeConfig } from '../billing/stripe.js';
import { calendarMonth, UsageLedger } from '../billing/usage.js';
import { AuthService, type UserAccount } from '../auth/auth.service.js';
import { ConsultationService } from '../services/consultation.service.js';
import { DisabledAIService, type AIService } from '../services/ai.service.js';
import type { ConsultationRepository } from '../repositories/consultation.repository.js';
import { SqliteStorage, SqliteConsultationRepository } from '../repositories/sqlite.js';
import { AppError } from './errors.js';
import { configureCors } from './plugins/cors.js';
import { deviceRoutes } from './routes/devices.js';
import { consultationRoutes } from './routes/consultations.js';
import { healthRoutes } from './routes/health.js';

export interface AppContext {
  storage: SqliteStorage;
  auth: AuthService;
  budget: UsageLedger;
  consultations: ConsultationService;
}

export interface AppOptions {
  registrationOpen?: boolean;
  pilotMode?: boolean;
  publicFeatures?: Pick<Capabilities, 'speech' | 'serverSpeech' | 'ai' | 'priceCents' | 'localGemini'>;
  stripe?: StripeConfig;
  stripeClient?: Stripe;
  monthlyGenerations?: number;
  monthlyMinutes?: number;
  registerExtras?: (app: FastifyInstance, context: AppContext) => Promise<void>;
  repository?: ConsultationRepository;
  auth?: AuthService;
  users?: readonly UserAccount[];
  databasePath?: string;
  aiService?: AIService;
  allowedOrigins?: readonly string[];
  secureCookies?: boolean;
  logger?: boolean;
  clock?: () => Date;
}

/** The server, API tests and future clients all use this application composition. */
export async function createApp(options: AppOptions): Promise<FastifyInstance> {
  if (options.pilotMode && options.stripe) throw new Error('Le mode pilote et Stripe sont incompatibles.');
  const storage = new SqliteStorage(options.databasePath ?? (options.repository && options.auth ? ':memory:' : './data/stelia.sqlite'));
  const app = Fastify({
    logger: options.logger ? { redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'] } : false,
    logController: new Fastify.LogController({ disableRequestLogging: true }),
    bodyLimit: 1_000_000,
    requestTimeout: 120_000,
  });
  app.addHook('onClose', async () => { storage.close(); });
  const origins = options.allowedOrigins ?? ['http://localhost:5173', 'http://127.0.0.1:5173'];
  app.addHook('onRequest', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (request.method !== 'GET' && request.method !== 'HEAD' && request.method !== 'OPTIONS') {
      const origin = request.headers.origin;
      if (origin && !origins.includes(origin)) throw new AppError(403, 'ORIGIN_FORBIDDEN', 'Origine de la requête refusée.');
    }
  });
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof z.ZodError) {
      return reply.code(400).send({ error: {
        code: 'VALIDATION_ERROR', message: 'Données invalides.',
        details: error.issues.map(({ path, message }) => ({ path, message })),
      } });
    }
    if (error instanceof AppError) return reply.code(error.statusCode).send({ error: { code: error.code, message: error.message } });
    // Do not log request bodies, provider responses or error messages containing patient data.
    const status = typeof error === 'object' && error && 'statusCode' in error ? Number(error.statusCode) : 500;
    if (status >= 400 && status < 500) return reply.code(status).send({ error: { code: 'BAD_REQUEST', message: 'Requête invalide.' } });
    app.log.error({ code: 'INTERNAL_ERROR' }, 'Unhandled application error');
    return reply.code(500).send({ error: { code: 'INTERNAL_ERROR', message: 'Une erreur interne est survenue.' } });
  });
  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Route introuvable.' } }));
  try {
    const { database } = storage;
    const users = options.users ?? [];
    const registration = !!options.registrationOpen;
    const pilot = !!options.pilotMode;
    const accounts = new Accounts(database, users);
    if (!options.auth && !users.length && !registration && !database.prepare('SELECT 1 FROM accounts LIMIT 1').get()) {
      throw new ConfigurationError('Aucun compte local disponible. Vérifiez SQLITE_PATH, configurez un compte ou ouvrez les inscriptions avec STELIA_REGISTRATION.');
    }
    const auth = options.auth ?? new AuthService(users, storage.sessions, options.secureCookies, Date.now, accounts);
    const features = options.publicFeatures ?? { speech: false, serverSpeech: false, ai: false, priceCents: 1990 };
    const stripe = options.stripe && new StripeSubscriptions(database, options.stripe, features.priceCents, options.stripeClient);
    const now = () => options.clock?.().getTime() ?? Date.now();
    const monthlyGenerations = options.monthlyGenerations ?? 120;
    const monthlyMinutes = options.monthlyMinutes ?? 600;
    const budget = new UsageLedger(database,
      (ownerId, at) => stripe?.state(ownerId, at).allowance ?? { active: pilot, ...calendarMonth(at) },
      { generations: monthlyGenerations, minutes: monthlyMinutes }, now);
    const service = new ConsultationService(options.repository ?? new SqliteConsultationRepository(storage),
      options.aiService ?? new DisabledAIService(), options.clock, budget);

    await configureCors(app, origins);
    await app.register(healthRoutes, { checkStorage: () => storage.checkWritable() });
    app.get('/api/capabilities', (): Capabilities => ({
      ai: features.ai, speech: features.speech, serverSpeech: features.serverSpeech,
      ...(features.localGemini && { localGemini: true as const }),
      priceCents: features.priceCents, monthlyGenerations, monthlyMinutes, registration, billing: !!stripe, pilot,
    }));
    app.post('/api/auth/register', async (request, reply) => {
      if (!registration) throw new AppError(403, 'REGISTRATION_CLOSED', 'Les inscriptions sont fermées.');
      const { username, password } = RegisterSchema.parse(request.body);
      const result = await auth.register(username, password, request.ip);
      reply.code(201).header('Set-Cookie', auth.cookie(result.token));
      return { user: result.user, recoveryCode: result.recoveryCode };
    });
    app.post('/api/auth/recover', async (request, reply) => {
      const { username, recoveryCode, password } = RecoverSchema.parse(request.body);
      const result = await auth.recover(username, recoveryCode, password, request.ip);
      reply.header('Set-Cookie', auth.cookie(result.token));
      return { user: result.user, recoveryCode: result.recoveryCode };
    });
    app.post('/api/auth/login', async (request, reply) => {
      const { username, password } = LoginSchema.parse(request.body);
      const session = await auth.login(username, password, request.ip);
      reply.header('Set-Cookie', auth.cookie(session.token));
      return { user: session.user };
    });
    app.get('/api/auth/session', (request) => ({ user: auth.authenticate(request) }));
    app.post('/api/auth/logout', (request, reply) => {
      auth.logout(request);
      return reply.header('Set-Cookie', auth.clearCookie()).code(204).send();
    });
    const hasPaidService = (features.ai && monthlyGenerations > 0) || (features.serverSpeech && monthlyMinutes > 0);
    registerBilling(app, auth, budget, stripe, pilot, now, hasPaidService);
    deviceRoutes(app, service, auth, now);
    await app.register(async (scope) => { await consultationRoutes(scope, service, auth); });
    if (options.registerExtras) await options.registerExtras(app, { storage, auth, budget, consultations: service });
    await app.ready();
    return app;
  } catch (error) {
    await app.close();
    throw error;
  }
}
