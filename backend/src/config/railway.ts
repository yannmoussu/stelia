import { statSync } from 'node:fs';
import { ConfigurationError, readConfig } from './env.js';

// This deployment profile deliberately accepts only a private, synthetic-data pilot.
// No local .env, live provider, public registration or arbitrary Host can change it.
export function readRailwayPilot(
  env: NodeJS.ProcessEnv,
  isDirectory = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory(),
) {
  const domain = env.RAILWAY_PUBLIC_DOMAIN;
  if (!domain || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.up\.railway\.app$/.test(domain)) {
    throw new ConfigurationError('Générez un domaine public Railway pour ce service.');
  }
  if (!env.RAILWAY_VOLUME_NAME || env.RAILWAY_VOLUME_MOUNT_PATH !== '/data' ||
      !isDirectory('/data')) {
    throw new ConfigurationError('Attachez le volume persistant Railway au service sur /data.');
  }
  if (!env.STELIA_PASSWORD_HASH) {
    throw new ConfigurationError('Configurez STELIA_PASSWORD_HASH pour le compte privé de démonstration.');
  }
  return readConfig({
    NODE_ENV: 'production',
    HOST: '0.0.0.0',
    PORT: env.PORT || '8080',
    CORS_ORIGIN: 'https://' + domain,
    SQLITE_PATH: '/data/stelia.sqlite',
    STELIA_USERNAME: 'demo',
    STELIA_PASSWORD_HASH: env.STELIA_PASSWORD_HASH,
    STELIA_PILOT: 'true',
    STELIA_BROWSER_SPEECH: env.STELIA_BROWSER_SPEECH,
  });
}
