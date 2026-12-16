import { stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';
import { ConfigurationError } from '../config/env.js';

// A QR scan, a reload and opening a saved consultation all enter React directly.
// Never serve the SPA in place of an unknown API route or missing asset.
const pages = [
  '/aide', '/login', '/logout', '/register', '/recover', '/dicter', '/app',
  '/account', '/consultation/:id',
];

export async function frontendRoutes(app: FastifyInstance) {
  const root = resolve(import.meta.dirname, '../../../frontend/dist');
  const assets = join(root, 'assets');
  try {
    if (!(await stat(join(root, 'index.html'))).isFile() || !(await stat(assets)).isDirectory()) throw new Error();
  } catch {
    throw new ConfigurationError('Interface absente. Exécutez npm run build à la racine du dépôt.');
  }
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Robots-Tag', 'noindex, nofollow');
    reply.header('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
    reply.header('Content-Security-Policy', [
      "default-src 'self'", "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'",
      "form-action 'self'", "img-src 'self' data: blob:", "style-src 'self' 'unsafe-inline'",
      "media-src 'self' blob:",
    ].join('; '));
  });
  await app.register(fastifyStatic, {
    root, serve: true, wildcard: false, dotfiles: 'deny', cacheControl: false,
    globIgnore: ['**/*.map'],
    setHeaders(reply, file) {
      // Only Vite's fingerprinted assets may outlive this deployment.
      if (file.startsWith(assets + sep)) reply.header('Cache-Control', 'public, max-age=31536000, immutable');
    },
  });
  for (const page of pages) {
    app.get(page, (_request, reply) => reply.sendFile('index.html'));
  }
}
