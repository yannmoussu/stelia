import { z } from 'zod';
import { createHash } from 'node:crypto';
import { isPasswordHash } from '../auth/password.js';

const UserSchema = z.strictObject({
  id: z.uuid(),
  username: z.string().trim().min(1).max(120),
  passwordHash: z.string().refine(isPasswordHash),
});

export class ConfigurationError extends Error {}

function assertSetting(valid: unknown, message: string): asserts valid {
  if (!valid) throw new ConfigurationError(message);
}
function serviceUrl(value: string, setting: string, production: boolean) {
  const url = URL.canParse(value) && new URL(value);
  assertSetting(url && !url.username && !url.password && !url.hash && !url.search &&
    (url.protocol === 'https:' || (!production && url.protocol === 'http:' &&
      ['localhost','127.0.0.1','[::1]'].includes(url.hostname))), setting + ' doit être une URL HTTPS valide (HTTP local en développement).');
  return url;
}
function accounts(env: NodeJS.ProcessEnv) {
  const username = env.STELIA_USERNAME?.trim();
  const digest = createHash('sha256').update(`stelia-user:${username ?? ''}`).digest('hex');
  const id = `${digest.slice(0,8)}-${digest.slice(8,12)}-5${digest.slice(13,16)}-a${digest.slice(17,20)}-${digest.slice(20,32)}`;
  if (!env.STELIA_USERS_JSON && !username && !env.STELIA_PASSWORD_HASH) return [];
  let data: unknown;
  try {
    data = env.STELIA_USERS_JSON ? JSON.parse(env.STELIA_USERS_JSON) :
      [{id, username, passwordHash: env.STELIA_PASSWORD_HASH}];
  } catch { throw new ConfigurationError('STELIA_USERS_JSON contient un JSON invalide.'); }
  const parsed = z.array(UserSchema).min(1).safeParse(data);
  assertSetting(parsed.success, 'Compte invalide. Vérifiez STELIA_USERNAME et STELIA_PASSWORD_HASH ou STELIA_USERS_JSON.');
  const users = parsed.data;
  assertSetting(new Set(users.map(u => u.id)).size === users.length && new Set(users.map(u => u.username)).size === users.length,
    'Les identifiants et noms de comptes doivent être uniques.');
  return users;
}

export function readConfig(env: NodeJS.ProcessEnv = process.env, localDev = false) {
  const production = env.NODE_ENV === 'production';
  const host = env.HOST || '127.0.0.1';
  const local = !production && ['127.0.0.1','localhost','::1'].includes(host);
  const numberSetting = (name: string, fallback: number, min: number, max: number) => {
    const n = Number(env[name] ?? fallback);
    assertSetting(Number.isSafeInteger(n) && n >= min && n <= max, name + ' hors limites.');
    return n;
  };
  const enabled = (name: string, fallback = false) => {
    const v = env[name];
    assertSetting(!v || v === 'true' || v === 'false', name + ' doit valoir true ou false.');
    return v ? v === 'true' : fallback;
  };
  const users = accounts(env);
  const existingAccounts = enabled('STELIA_EXISTING_ACCOUNTS');
  const registrationOpen = enabled('STELIA_REGISTRATION', localDev && local && !users.length && !existingAccounts);
  assertSetting(users.length || registrationOpen || existingAccounts, 'Compte absent. Renseignez STELIA_USERNAME et STELIA_PASSWORD_HASH ou activez STELIA_REGISTRATION.');
  const secureCookies = production || enabled('STELIA_SECURE_COOKIES');
  const origins = (env.CORS_ORIGIN || 'http://localhost:5173,http://127.0.0.1:5173').split(',').map(origin =>
    serviceUrl(origin.trim(), 'CORS_ORIGIN', production && !!env.CORS_ORIGIN).origin);
  const priceCents = numberSetting('STELIA_PRICE_CENTS',1990,1,100000);
  assertSetting(priceCents === 1990 || priceCents === 2490, 'Choisissez 1990 ou 2490 pour STELIA_PRICE_CENTS.');
  const secretKey = env.STRIPE_SECRET_KEY, webhookSecret = env.STRIPE_WEBHOOK_SECRET, priceId = env.STRIPE_PRICE_ID;
  const allowLive = enabled('STRIPE_ALLOW_LIVE');
  let stripe;
  if (secretKey || webhookSecret || priceId || allowLive) {
    assertSetting(secretKey && webhookSecret && priceId && env.STELIA_APP_URL, 'Stripe incomplet. Vérifiez les deux secrets, STRIPE_PRICE_ID et STELIA_APP_URL.');
    assertSetting(!allowLive || production, 'Stripe réel nécessite NODE_ENV=production.');
    const appUrl = serviceUrl(env.STELIA_APP_URL,'STELIA_APP_URL',production).origin;
    assertSetting(origins.includes(appUrl), 'Ajoutez STELIA_APP_URL aux origines autorisées.');
    stripe = {secretKey, webhookSecret, priceId, appUrl, allowLive};
  }
  const pilotMode = enabled('STELIA_PILOT', localDev && local && !stripe);
  assertSetting(!(pilotMode && (stripe || (registrationOpen && !local))), 'Mode pilote incompatible avec Stripe ou des inscriptions publiques hors poste local.');
  const aiEndpoint = env.AI_ENDPOINT, aiToken = env.AI_API_KEY, aiModel = env.AI_MODEL;
  const ai = enabled('AI_APPROVED');
  if (ai || aiEndpoint || aiToken || aiModel) {
    assertSetting(aiEndpoint && aiToken?.trim() && aiModel?.trim() && aiModel.length <= 200, 'IA incomplète. Vérifiez AI_ENDPOINT, AI_API_KEY et AI_MODEL.');
    assertSetting(serviceUrl(aiEndpoint,'AI_ENDPOINT',production).hostname.length <= 100,'AI_ENDPOINT invalide.');
  }
  const endpoint = env.STT_ENDPOINT, key = env.STT_API_KEY, model = env.STT_MODEL;
  let transcription;
  const audio = enabled('STT_APPROVED');
  if (audio || endpoint || key || model) {
    assertSetting(endpoint && key && key.trim() && model && model.trim() && model.length <= 200, 'Transcription incomplète. Vérifiez STT_ENDPOINT, STT_MODEL et STT_API_KEY.');
    serviceUrl(endpoint, 'STT_ENDPOINT',production);
    if (audio) transcription = {endpoint,key,model};
  }
  const speech = enabled('STELIA_BROWSER_SPEECH');
  const privatePilot = production && pilotMode && !registrationOpen && users.length > 0 &&
    origins.length === 1 && origins[0]?.startsWith('https://');
  assertSetting(!speech || local || privatePilot,
    'La dictée via le navigateur nécessite un développement local ou un pilote privé en HTTPS.');
  const publicFeatures = {speech: speech && !transcription, serverSpeech: !!transcription, ai, priceCents};
  return {
    users, host, port:numberSetting('PORT',3000,1,65535), origins, secureCookies,
    databasePath: env.SQLITE_PATH || './data/stelia.sqlite',
    aiEndpoint: ai ? aiEndpoint : undefined, aiToken, aiModel, aiTimeoutMs:numberSetting('AI_TIMEOUT_MS',30000,100,120000),
    registrationOpen, pilotMode, stripe, publicFeatures, transcription, metrics:enabled('STELIA_METRICS'),
    monthlyGenerations:numberSetting('STELIA_GENERATIONS',120,0,10000),
    monthlyMinutes:numberSetting('STELIA_MINUTES',600,0,100000),
  };
}
export type Configuration = ReturnType<typeof readConfig>;
export function startupMessage(error: unknown) {
  if (error instanceof ConfigurationError) return error.message;
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  if (code === 'EADDRINUSE') return 'Port déjà utilisé. Arrêtez l’autre serveur ou modifiez PORT.';
  if (code === 'EACCES' || code === 'EPERM') return 'Accès refusé. Vérifiez les permissions du stockage et du port.';
  if (code === 'ERR_SQLITE_ERROR' || code === 'ENOENT' || code === 'ENOTDIR' || code === 'EROFS')
    return 'Stockage indisponible. Vérifiez SQLITE_PATH, le disque et les permissions.';
  return 'Vérifiez la version du stockage, les paramètres de paiement et les services configurés.';
}
