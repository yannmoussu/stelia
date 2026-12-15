import type { FastifyInstance } from 'fastify';

export async function healthRoutes(fastify: FastifyInstance, options: { checkStorage?: () => void }) {
  fastify.get('/health', async () => ({ status: 'ok' }));
  fastify.get('/readyz', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    try {
      if (!options.checkStorage) throw new Error('No storage probe');
      options.checkStorage();
      return { status: 'ready' };
    } catch {
      fastify.log.error({ code: 'STORAGE_UNAVAILABLE' }, 'Storage write probe failed');
      return reply.code(503).send({ status: 'unavailable' });
    }
  });
}
