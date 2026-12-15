import type { Billing } from '@stelia/contracts';
import type { FastifyInstance } from 'fastify';
import { AppError } from '../api/errors.js';
import type { AuthService } from '../auth/auth.service.js';
import type { StripeSubscriptions } from './stripe.js';
import type { UsageLedger } from './usage.js';

async function withBilling<T>(request: () => Promise<T>) {
  try {
    return await request();
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(503, 'BILLING_UNAVAILABLE', 'Le service de facturation est indisponible. Réessayez plus tard.');
  }
}

export function registerBilling(
  app: FastifyInstance, auth: AuthService, budget: UsageLedger,
  stripe: StripeSubscriptions | undefined, pilot: boolean, now: () => number, hasPaidService: boolean,
) {
  const checkoutEnabled = stripe?.testMode || hasPaidService;
  app.get('/api/billing', (request): Billing => {
    const { id } = auth.expectedUser(request, false);
    const { active, generations, seconds, minutes, resetsAt } = budget.summary(id);
    const state = stripe?.state(id, now());
    return {
      mode: stripe ? 'stripe' : pilot ? 'pilot' : 'disabled',
      testMode: !!stripe?.testMode,
      status: state?.status ?? (pilot ? 'active' : 'inactive'),
      canGenerate: active && generations.used < generations.limit,
      canTranscribe: active && seconds < minutes.limit * 60,
      canCheckout: checkoutEnabled && !!state?.canCheckout,
      canManage: state?.canManage ?? false,
      renewsAt: state?.renewsAt ?? null,
      cancelAtPeriodEnd: !!state?.cancelAtPeriodEnd,
      generations, minutes, resetsAt,
    };
  });

  for (const action of ['checkout', 'portal'] as const) {
    app.post('/api/billing/' + action, async (request) => {
      const { id } = auth.expectedUser(request);
      if (!stripe) throw new AppError(503, 'BILLING_NOT_CONFIGURED', 'La facturation en ligne est désactivée.');
      if (action === 'checkout' && !checkoutEnabled) {
        throw new AppError(503, 'CHECKOUT_UNAVAILABLE', 'Aucun service payant n’est disponible pour cet abonnement.');
      }
      return withBilling(() => stripe[action](id));
    });
  }

  if (!stripe) return;
  // Limit raw body parsing to this single route. Stripe authenticates the original bytes.
  app.register(async (scope) => {
    scope.removeContentTypeParser('application/json');
    scope.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_request, body, done) => done(null, body));
    scope.post<{ Body: Buffer }>('/api/billing/webhook', async (request, reply) => {
      const signature = request.headers['stripe-signature'];
      if (typeof signature !== 'string' || !Buffer.isBuffer(request.body)) {
        throw new AppError(400, 'STRIPE_INVALID_SIGNATURE', 'Notification de paiement non vérifiée.');
      }
      await withBilling(() => stripe.webhook(request.body, signature));
      return reply.code(204).send();
    });
  });
}
