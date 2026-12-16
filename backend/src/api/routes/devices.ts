import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PairingClaimSchema, PairingTargetSchema } from '@stelia/contracts';
import type { AuthService } from '../../auth/auth.service.js';
import type { ConsultationService } from '../../services/consultation.service.js';
import { AppError } from '../errors.js';

const Params = z.strictObject({ id: z.uuid() });
const lifespan = 120_000;
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
type Ticket = { owner: string; consultationId: string; hash: string | null; expires: number };

/** Ephemeral, per API instance. No link survives a restart or enters a database backup. */
export function deviceRoutes(app: FastifyInstance, service: ConsultationService, auth: AuthService, now: () => number) {
  const tickets = new Map<string, Ticket>();
  function expire() {
    const time = now();
    for (const [id, ticket] of tickets) if (ticket.expires <= time) tickets.delete(id);
  }
  const timer = setInterval(expire, 30_000);
  timer.unref();
  app.addHook('onClose', async () => { clearInterval(timer); tickets.clear(); });

  app.get('/api/sync', request => ({ revision: service.revision(auth.expectedUser(request).id) }));
  app.get('/api/sync/:id', request => ({
    revision: service.revision(auth.expectedUser(request).id, Params.parse(request.params).id),
  }));

  app.post('/api/pairings', (request, reply) => {
    const owner = auth.expectedUser(request).id;
    const { consultationId } = PairingTargetSchema.parse(request.body);
    service.revision(owner, consultationId);
    expire();
    let count = 0;
    for (const [id, ticket] of tickets) {
      if (ticket.owner !== owner) continue;
      if (ticket.consultationId === consultationId) tickets.delete(id);
      else count++;
    }
    if (count >= 8 || tickets.size >= 4096) {
      throw new AppError(429, 'PAIRING_LIMIT', 'Trop de QR codes en attente. Réessayez dans deux minutes.');
    }
    const token = randomBytes(32).toString('base64url');
    const id = randomUUID();
    tickets.set(id, { owner, consultationId, hash: digest(token), expires: now() + lifespan });
    return reply.code(201).send({ id, token, expiresIn: lifespan });
  });

  app.post('/api/pairings/claim', request => {
    const owner = auth.expectedUser(request).id;
    const hash = digest(PairingClaimSchema.parse(request.body).token);
    expire();
    for (const ticket of tickets.values()) {
      if (ticket.owner !== owner || ticket.hash !== hash) continue;
      // No await between checking the owner and consuming the single-use token.
      service.revision(owner, ticket.consultationId);
      ticket.hash = null;
      return { consultationId: ticket.consultationId };
    }
    throw new AppError(410, 'INVALID_PAIRING', 'Ce code est expiré, déjà utilisé ou associé à un autre compte. Vérifiez le compte puis scannez un nouveau code.');
  });

  app.get('/api/pairings/:id', request => {
    const owner = auth.expectedUser(request).id;
    const ticket = tickets.get(Params.parse(request.params).id);
    if (!ticket || ticket.owner !== owner || ticket.expires <= now()) return { state: 'expired' };
    return { state: ticket.hash === null ? 'claimed' : 'waiting' };
  });

  app.delete('/api/pairings/:id', (request, reply) => {
    const owner = auth.expectedUser(request).id;
    const { id } = Params.parse(request.params);
    if (tickets.get(id)?.owner === owner) tickets.delete(id);
    return reply.code(204).send();
  });
}
