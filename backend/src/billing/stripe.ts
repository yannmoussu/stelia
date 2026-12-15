import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import Stripe from 'stripe';
import { AppError } from '../api/errors.js';
import { calendarMonth } from './usage.js';

export interface StripeConfig {
  secretKey: string;
  priceId: string;
  webhookSecret: string;
  appUrl: string;
  allowLive?: boolean;
}

export type BillingStatus = 'active' | 'past_due' | 'inactive' | 'canceled';

export class StripeSubscriptions {
  private readonly client: Stripe;
  private readonly live: number;
  private readonly returnUrl: string;

  constructor(
    private readonly db: DatabaseSync,
    private readonly config: StripeConfig,
    private readonly priceCents: number,
    client?: Stripe,
  ) {
    const url = new URL(config.appUrl);
    const live = config.secretKey.startsWith('sk_live_');
    if ((live && !config.allowLive) || (!live && !config.secretKey.startsWith('sk_test_'))
      || !config.webhookSecret.startsWith('whsec_') || !config.priceId.startsWith('price_')
      || ![1990, 2490].includes(priceCents) || url.username || url.password
      || (url.protocol !== 'https:' && !(url.protocol === 'http:' && !live && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)))) {
      throw new Error('Configuration Stripe invalide.');
    }
    this.live = Number(live);
    this.returnUrl = url.origin + '/account';
    this.client = client ?? new Stripe(config.secretKey, { timeout: 8_000, maxNetworkRetries: 1 });
    db.exec(`
      CREATE TABLE IF NOT EXISTS billing_customers (
        owner_id TEXT NOT NULL,
        live INTEGER NOT NULL,
        customer_id TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'inactive',
        price_id TEXT,
        amount_cents INTEGER,
        period_start INTEGER,
        period_end INTEGER,
        cancel_at_end INTEGER NOT NULL DEFAULT 0,
        checkout_id TEXT,
        checkout_key TEXT NOT NULL,
        sequence INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (owner_id, live)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS billing_events (event_id TEXT PRIMARY KEY, received_at INTEGER NOT NULL) STRICT;
    `);
  }

  get testMode() { return this.live === 0; }

  private customer(ownerId: string) {
    return this.db.prepare('SELECT * FROM billing_customers WHERE owner_id=? AND live=?').get(ownerId, this.live);
  }

  private validPrice(price: Stripe.Price) {
    return price.id === this.config.priceId && price.livemode === !!this.live && price.currency === 'eur'
      && price.billing_scheme === 'per_unit' && price.unit_amount === this.priceCents
      && price.tax_behavior === 'inclusive' && price.recurring?.interval === 'month'
      && price.recurring.interval_count === 1 && price.recurring.usage_type === 'licensed';
  }

  state(ownerId: string, now: number) {
    const row = this.customer(ownerId);
    const start = Number(row?.period_start);
    const end = Number(row?.period_end);
    let status = (row?.status ?? 'inactive') as BillingStatus;
    const validPeriod = start <= now && end > now;
    if (status === 'active' && (!validPeriod || row?.price_id !== this.config.priceId || row.amount_cents !== this.priceCents)) {
      status = row?.cancel_at_end ? 'canceled' : 'past_due';
    }
    return {
      status,
      canManage: !!row,
      canCheckout: status === 'inactive' || status === 'canceled',
      cancelAtPeriodEnd: !!row?.cancel_at_end && status === 'active',
      renewsAt: validPeriod ? new Date(end).toISOString() : null,
      allowance: { active: status === 'active', ...(validPeriod ? { start, end } : calendarMonth(now)) },
    };
  }

  private async ensureCustomer(ownerId: string) {
    const prior = this.customer(ownerId);
    if (prior) return String(prior.customer_id);
    const accountKey = createHash('sha256').update('stelia/customer/' + ownerId).digest('hex');
    const customer = await this.client.customers.create({}, { idempotencyKey: accountKey });
    this.db.prepare('INSERT OR IGNORE INTO billing_customers (owner_id,live,customer_id,checkout_key) VALUES (?,?,?,?)')
      .run(ownerId, this.live, customer.id, randomUUID());
    const row = this.customer(ownerId);
    if (!row) throw new Error('Création de compte de facturation impossible.');
    return String(row.customer_id);
  }

  async checkout(ownerId: string) {
    const price = await this.client.prices.retrieve(this.config.priceId);
    if (!price.active || !this.validPrice(price)) throw new AppError(503, 'PRICE_MISMATCH', 'Le prix configuré ne correspond pas au tarif affiché.');
    const customer = await this.ensureCustomer(ownerId);
    await this.sync(customer);
    if (!this.state(ownerId, Date.now()).canCheckout) {
      throw new AppError(409, 'SUBSCRIPTION_EXISTS', 'Gérez votre abonnement depuis le portail de facturation.');
    }
    const row = this.customer(ownerId)!;
    let key = String(row.checkout_key);
    if (row.checkout_id) {
      const session = await this.client.checkout.sessions.retrieve(String(row.checkout_id));
      if (session.status === 'open' && session.url && session.amount_total === this.priceCents && session.currency === 'eur') {
        return { url: session.url };
      }
      if (session.status === 'open') await this.client.checkout.sessions.expire(session.id);
      this.db.prepare('UPDATE billing_customers SET checkout_id=NULL,checkout_key=? WHERE customer_id=? AND checkout_id=?')
        .run(randomUUID(), customer, session.id);
      key = String(this.customer(ownerId)!.checkout_key);
    }
    const session = await this.client.checkout.sessions.create({
      mode: 'subscription', customer, line_items: [{ price: price.id, quantity: 1 }],
      allowed_payment_method_types: ['card'], locale: 'fr',
      success_url: this.returnUrl + '?checkout=success',
      cancel_url: this.returnUrl + '?checkout=cancel',
    }, { idempotencyKey: key });
    if (!session.url || session.amount_total !== this.priceCents || session.currency !== 'eur') {
      throw new AppError(503, 'CHECKOUT_UNAVAILABLE', 'Le paiement est temporairement indisponible.');
    }
    this.db.prepare('UPDATE billing_customers SET checkout_id=? WHERE customer_id=? AND checkout_key=?')
      .run(session.id, customer, key);
    return { url: session.url };
  }

  async portal(ownerId: string) {
    const row = this.customer(ownerId);
    if (!row) throw new AppError(404, 'BILLING_NOT_FOUND', 'Aucun abonnement associé à ce compte.');
    const { url } = await this.client.billingPortal.sessions.create({
      customer: String(row.customer_id), return_url: this.returnUrl, locale: 'fr',
    });
    return { url };
  }

  async webhook(payload: Buffer, signature: string) {
    let event: Stripe.Event;
    try {
      event = this.client.webhooks.constructEvent(payload, signature, this.config.webhookSecret);
      if (event.livemode !== !!this.live) throw new Error('Mode incorrect');
    } catch {
      throw new AppError(400, 'STRIPE_INVALID_SIGNATURE', 'Notification de paiement non vérifiée.');
    }
    if (!event.type.startsWith('customer.subscription.') && !event.type.startsWith('invoice.')
      && event.type !== 'checkout.session.completed') return;
    if (this.db.prepare('SELECT 1 FROM billing_events WHERE event_id=?').get(event.id)) return;
    const object = event.data.object;
    const customer = 'customer' in object ? object.customer : undefined;
    const id = typeof customer === 'string' ? customer : customer?.id;
    if (id) await this.sync(id);
    this.db.prepare('INSERT OR IGNORE INTO billing_events VALUES (?,?)').run(event.id, Date.now());
  }

  /** Re-read Stripe instead of applying stale payloads. A newer sync supersedes any late response. */
  private async sync(customer: string) {
    const row = this.db.prepare(`
      UPDATE billing_customers SET sequence=sequence+1 WHERE customer_id=? AND live=? RETURNING sequence
    `).get(customer, this.live);
    if (!row) return;

    const subscriptions = await this.client.subscriptions.list({
      customer, status: 'all', expand: ['data.latest_invoice'], limit: 100,
    });
    const current = subscriptions.data.filter((sub) => sub.status !== 'canceled' && sub.status !== 'incomplete_expired');
    const sub = current[0];
    const item = sub?.items.data[0];
    const invoice = sub?.latest_invoice;
    let status: BillingStatus = subscriptions.data.length === 0 ? 'inactive' : 'canceled';
    if (sub) {
      // No entitlements for an unknown product, a trial, multiple subscriptions, or an unpaid renewal.
      status = current.length === 1 && !subscriptions.has_more && sub.livemode === !!this.live
        && sub.status === 'active' && !sub.pause_collection && sub.items.data.length === 1
        && item?.quantity === 1 && this.validPrice(item.price) && invoice && typeof invoice !== 'string'
        && invoice.status === 'paid' && invoice.currency === 'eur' && invoice.amount_paid === this.priceCents
        ? 'active' : 'past_due';
    }
    const changed = this.db.prepare(`
      UPDATE billing_customers SET status=?, price_id=?, amount_cents=?, period_start=?, period_end=?, cancel_at_end=?
      WHERE customer_id=? AND live=? AND sequence=?
    `).run(status, item?.price.id ?? null, item?.price.unit_amount ?? null,
      item ? item.current_period_start * 1000 : null, item ? item.current_period_end * 1000 : null,
      sub?.cancel_at_period_end ? 1 : 0, customer, this.live, Number(row.sequence));
    if (!changed.changes) throw new AppError(503, 'BILLING_SYNC_BUSY', 'Mise à jour de la facturation en cours. Réessayez.');
  }

  async reconcileAll() {
    const rows = this.db.prepare('SELECT customer_id FROM billing_customers WHERE live=?').all(this.live);
    for (const row of rows) await this.sync(String(row.customer_id));
    return rows.length;
  }
}
