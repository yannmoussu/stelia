import { randomBytes, randomUUID, X509Certificate } from 'node:crypto';
import { networkInterfaces, tmpdir } from 'node:os';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { build, preview } from 'vite';
import { createApp } from '../backend/dist/api/app.js';
import { createPasswordHash } from '../backend/dist/auth/auth.service.js';
import { registerOperations } from '../backend/dist/operations/routes.js';

// A temporary pilot for two devices on a trusted LAN. Never read the real
// account, .env, speech credentials or SQLite database on the developer's Mac.
const ips = Object.entries(networkInterfaces()).flatMap(([name, addresses]) =>
  (addresses ?? []).filter(a => a.family === 'IPv4' && !a.internal &&
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address))
    .map(a => ({ name, ip:a.address })));
const host = process.env.STELIA_MOBILE_HOST || ips.find(a => a.name === 'en0')?.ip || ips[0]?.ip;
if (!host || (host !== '127.0.0.1' && !ips.some(a => a.ip === host))) {
  console.error('Connectez le Mac au Wi-Fi privé. Vous pouvez préciser son adresse IPv4 avec STELIA_MOBILE_HOST.');
  process.exit(1);
}
const port = 4173;
const origin = 'https://' + host + ':' + port;

function tls() {
  const { STELIA_TLS_CERT:cert, STELIA_TLS_KEY:key } = process.env;
  if (cert && key) {
    const bytes = readFileSync(cert);
    if (!new X509Certificate(bytes).checkIP(host)) throw new Error('Certificat inadapté à cette adresse IP.');
    return { cert:bytes, key:readFileSync(key) };
  }
  const dir = mkdtempSync(join(tmpdir(), 'stelia-tls-'));
  try {
    const leaf = join(dir, 'site.pem'), privateKey = join(dir, 'key.pem');
    const result = spawnSync('mkcert', ['-cert-file', leaf, '-key-file', privateKey, host]);
    if (result.status !== 0) {
      throw new Error('Pour cet essai HTTPS, installez mkcert sur Mac (brew install mkcert puis mkcert -install) ou indiquez STELIA_TLS_CERT et STELIA_TLS_KEY pour ' + host + '.');
    }
    console.log('Sur le téléphone, faites confiance au certificat public rootCA.pem de votre mkcert. Son dossier est indiqué par mkcert -CAROOT. Ne partagez jamais sa clé privée.');
    return { cert:readFileSync(leaf), key:readFileSync(privateKey) };
  } finally { rmSync(dir, {recursive:true, force:true}); }
}

async function start() {
  const https = tls();
  process.env.VITE_API_BASE_URL = '/api';
  const base = {root:'frontend', envDir:false, build:{outDir:'../node_modules/.stelia-mobile'}};
  await build({...base, build:{...base.build, emptyOutDir:true}});
  const password = randomBytes(12).toString('base64url');
  const speech = process.env.STELIA_BROWSER_SPEECH === 'true';
  const api = await createApp({
    users:[{ id:randomUUID(), username:'demo', passwordHash:await createPasswordHash(password) }],
    allowedOrigins:[origin], secureCookies:true, databasePath:':memory:', pilotMode:true,
    publicFeatures:{ speech, serverSpeech:false, ai:false, priceCents:1990 },
    registerExtras:async (app, ctx) => registerOperations(app, ctx, {metrics:false}),
  });
  try {
    const target = await api.listen({ host:'127.0.0.1', port:0 });
    const site = await preview({
      ...base, configFile:false,
      preview:{ host, port, strictPort:true, https, cors:false, proxy:{ '/api':target } },
    });
    const close = async () => { await site.close(); await api.close(); };
    process.once('SIGINT', close);
    process.once('SIGTERM', close);
    console.log('\nEssai Stelia sur le même Wi-Fi · Cas fictifs uniquement');
    console.log(origin + '/app');
    console.log('Compte temporaire demo · Mot de passe ' + password);
    console.log('Les consultations de démonstration disparaissent à l’arrêt (Ctrl+C).');
    if (speech) console.log('Le navigateur peut transmettre l’audio à un service distant.');
  } catch (e) { await api.close(); throw e; }
}

start().catch(e => { console.error(e.message); process.exitCode = 1; });
