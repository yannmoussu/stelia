import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import Stripe from 'stripe';
import { createEmptyMedicalReport } from '@stelia/contracts';
import { createApp } from '../src/api/app.js';
import { UsageLedger, calendarMonth, reconcileUsage } from '../src/billing/usage.js';

const apps: FastifyInstance[] = [];
const databases: DatabaseSync[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
  for (const db of databases.splice(0)) db.close();
  vi.restoreAllMocks();
});

function ledger() {
  const db = new DatabaseSync(':memory:');
  databases.push(db);
  let at = Date.UTC(2026, 9, 20);
  let allowed = true;
  const open = () => new UsageLedger(db, (_id, now) => ({ active: allowed, ...calendarMonth(now) }),
    { generations: 2, minutes: 1 }, () => at);
  return { db, open, initial: open(), nextMonth: () => { at = Date.UTC(2026,10,1); }, block: () => { allowed = false; } };
}

describe('Durable usage accounting', () => {
  it('reserves first, blocks duplicate operations across instances, and keeps audio and generation budgets separate', () => {
    const { initial, open, db, nextMonth, block } = ledger();
    const consultationId = randomUUID();
    const a = initial.reserve('owner', consultationId, 1);
    expect(() => open().reserve('owner', consultationId, 1)).toThrow(/déjà/);
    a.complete();
    a.fail();
    expect(initial.summary('owner').generations.used).toBe(1);
    const audio = initial.reserveMinutes('owner', 'voice-key', 59.3);
    audio.complete();
    expect(() => initial.reserveMinutes('owner', 'voice-key', 1)).toThrow(/déjà/);
    expect(() => initial.reserveMinutes('owner', 'new-key', 1)).toThrow(/quota/);
    const b = initial.reserve('owner', consultationId, 2);
    b.complete();
    expect(() => initial.reserve('owner', consultationId, 3)).toThrow(/quota/);
    const rows = JSON.stringify(db.prepare('SELECT * FROM api_usage').all());
    expect(rows).not.toContain(consultationId);
    expect(rows).not.toContain('voice-key');
    expect(initial.summary('other-owner').generations.used).toBe(0);
    nextMonth();
    expect(initial.summary('owner').generations.used).toBe(0);
    expect(initial.summary('owner').seconds).toBe(0);
    block();
    expect(() => initial.reserveMinutes('owner', 'next', 1)).toThrow(/abonnement/);
    expect(() => initial.reserve('owner', consultationId, 3)).toThrow(/abonnement/);
  });

  it('reconciles an uncertain provider response exactly once and never voids a successful request', () => {
    const { initial, open, db } = ledger();
    const action = initial.reserve('owner', 'consultation', 1);
    action.fail();
    expect(() => open().reserve('owner', 'consultation', 1)).toThrow(/déjà/);
    expect(initial.summary('owner').generations.used).toBe(1);
    reconcileUsage(db, action.id, 'void');
    expect(initial.summary('owner').generations.used).toBe(0);
    const retry = initial.reserve('owner', 'consultation', 1);
    retry.complete();
    expect(() => reconcileUsage(db, retry.id, 'void')).toThrow();
    expect(() => reconcileUsage(db, action.id, 'billed')).toThrow();
    const timeout = initial.reserve('owner', 'consultation', 2);
    timeout.fail();
    reconcileUsage(db, timeout.id, 'billed');
    expect(open().summary('owner').generations.used).toBe(2);
  });
});

const stripe = { secretKey: 'sk_test_local', appUrl: 'http://localhost:5173', webhookSecret: 'whsec_local', priceId: 'price_pilot' };
const pricing = {
  id: stripe.priceId, active: true, livemode: false, billing_scheme: 'per_unit', unit_amount: 1990, currency: 'eur',
  tax_behavior: 'inclusive', recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
};
const customer = 'cus_test';
const profile = { username: 'test-login', password: 'testing-password' };

async function fixture() {
  const client = new Stripe(stripe.secretKey);
  let now = Date.now();
  const start = Math.floor(now / 1000) - 60;
  const end = start + 30 * 24 * 3600;
  let rows: unknown[] = [];
  const price = vi.spyOn(client.prices, 'retrieve').mockResolvedValue(pricing as Stripe.Response<Stripe.Price>);
  const setupCustomer = vi.spyOn(client.customers, 'create').mockResolvedValue({ id: customer } as Stripe.Response<Stripe.Customer>);
  const session = { id:'cs_test', url:'https://checkout.stripe.com/c/pay/cs_test', status: 'open', amount_total:1990, currency:'eur' };
  const checkout = vi.spyOn(client.checkout.sessions, 'create').mockResolvedValue(session as Stripe.Response<Stripe.Checkout.Session>);
  vi.spyOn(client.checkout.sessions, 'retrieve').mockResolvedValue(session as Stripe.Response<Stripe.Checkout.Session>);
  const portal = vi.spyOn(client.billingPortal.sessions, 'create').mockResolvedValue({url:'https://billing.stripe.com/p/session'} as Stripe.Response<Stripe.BillingPortal.Session>);
  const list = vi.fn(async () => ({ data: rows, has_more: false }));
  Object.assign(client.subscriptions, { list });
  const ai = vi.fn(async () => createEmptyMedicalReport());
  const app = await createApp({
    registrationOpen: true, stripe, stripeClient: client, monthlyGenerations: 1,
    databasePath: ':memory:', clock: () => new Date(now), aiService: { provider: 'offline', model:'mock', structureTranscript: ai },
  });
  apps.push(app);
  const account = await app.inject({ method:'POST', url:'/api/auth/register', payload:profile });
  const headers = { cookie: String(account.headers['set-cookie']).split(';')[0]!, 'x-stelia-user': account.json().user.id };
  const post = (url: string, payload?: object) => app.inject({ method: 'POST', url, headers, payload });
  const get = async () => (await app.inject({ url:'/api/billing',headers })).json();
  const subscription = {
    id:'sub_test', customer, status:'active', livemode:false, cancel_at_period_end:false,
    latest_invoice:{status:'paid',currency:'eur',amount_paid:1990},
    items:{data:[{price:pricing,quantity:1,current_period_start:start,current_period_end:end}]},
  };
  const deliver = (id: string, type: string, valid = true) => {
    const payload = JSON.stringify({id, type, livemode:false, data:{object:{customer}}}, null, 2);
    const signature = client.webhooks.generateTestHeaderString({payload,secret:stripe.webhookSecret});
    return app.inject({ method:'POST', url:'/api/billing/webhook', payload: valid ? payload : payload + ' ',
      headers:{'content-type':'application/json','stripe-signature':signature} });
  };
  return { post, get, ai, checkout, price, setupCustomer, list, portal, subscription, deliver,
    set: (overrides: object = {}) => { rows = [{...subscription, ...overrides}]; },
    expire: () => { now = (end + 1) * 1000; },
  };
}

describe('Stripe subscriptions with signed local notifications and simulated Stripe network', () => {
  it('rejects live keys by default and mismatched plan prices before opening Checkout', async () => {
    await expect(createApp({ databasePath: ':memory:', registrationOpen:true, stripe: {...stripe, secretKey:'sk_live_fake'} }))
      .rejects.toThrow(/Stripe/);
    const { price, post, setupCustomer, checkout } = await fixture();
    for (const override of [{unit_amount:2490},{currency:'usd'},{tax_behavior:'exclusive'},{recurring:{...pricing.recurring, interval:'year'}}]) {
      price.mockResolvedValueOnce({ ...pricing, ...override } as Stripe.Response<Stripe.Price>);
      expect((await post('/api/billing/checkout')).statusCode).toBe(503);
    }
    expect(setupCustomer).not.toHaveBeenCalled();
    expect(checkout).not.toHaveBeenCalled();
  });

  it('blocks real checkout before contacting Stripe if no paid service has a usable quota', async () => {
    const client = new Stripe('sk_test_local');
    const remote = vi.spyOn(client.prices, 'retrieve').mockRejectedValue(new Error('Unexpected request'));
    const app = await createApp({
      registrationOpen: true, databasePath: ':memory:', stripeClient: client,
      stripe: { ...stripe, appUrl: 'https://example.test', secretKey:'sk_live_fake', allowLive:true },
      publicFeatures: { ai:true, speech:false, serverSpeech:false, priceCents:1990 }, monthlyGenerations: 0,
    });
    apps.push(app);
    const account = await app.inject({ method:'POST', url:'/api/auth/register', payload:profile });
    const headers = { cookie: String(account.headers['set-cookie']).split(';')[0]!, 'x-stelia-user': account.json().user.id };
    expect((await app.inject({ url:'/api/billing',headers })).json()).toMatchObject({ testMode:false, canCheckout:false });
    expect((await app.inject({ method:'POST', url:'/api/billing/checkout',headers })).statusCode).toBe(503);
    expect(remote).not.toHaveBeenCalled();
  });

  it('reuses open Checkout, verifies raw event bytes and checks the current subscription independently of event order', async () => {
    const { post, get, checkout, setupCustomer, list, portal, deliver, set, subscription, expire } = await fixture();
    expect(await get()).toMatchObject({status:'inactive',testMode:true,canGenerate:false,canManage:false,canCheckout:true});
    const result = await post('/api/billing/checkout');
    expect(result.statusCode).toBe(200);
    expect((await post('/api/billing/checkout')).json()).toEqual(result.json());
    expect(setupCustomer.mock.calls[0]?.[0]).toEqual({});
    expect(checkout).toHaveBeenCalledTimes(1);
    expect(checkout.mock.calls[0]?.[0]).toMatchObject({ customer, mode:'subscription', line_items:[{price:pricing.id,quantity:1}] });
    expect(JSON.stringify(checkout.mock.calls)).not.toContain(profile.username);
    set();
    expect((await deliver('bad', 'invoice.paid', false)).statusCode).toBe(400);
    expect((await get()).canGenerate).toBe(false);
    expect((await deliver('evt1', 'invoice.paid')).statusCode).toBe(204);
    expect(await get()).toMatchObject({status:'active',canGenerate:true,canManage:true,canCheckout:false});
    expect((await post('/api/billing/portal')).statusCode).toBe(200);
    expect(portal.mock.calls[0]?.[0]).toMatchObject({customer,return_url:stripe.appUrl+'/account'});
    const calls = list.mock.calls.length;
    expect((await deliver('evt1', 'invoice.paid')).statusCode).toBe(204);
    expect(list).toHaveBeenCalledTimes(calls);
    set({status:'past_due'});
    await deliver('evt2', 'invoice.payment_failed');
    await deliver('evt0', 'invoice.paid');
    expect(await get()).toMatchObject({status:'past_due',canGenerate:false,canTranscribe:false});
    set({ items: { data:[{ ...subscription.items.data[0], price:{...pricing,id:'price_other'} }] } });
    await deliver('evt3', 'customer.subscription.updated');
    expect((await get()).canGenerate).toBe(false);
    set({cancel_at_period_end:true});
    await deliver('evt4', 'invoice.paid');
    expect(await get()).toMatchObject({status:'active',cancelAtPeriodEnd:true,canGenerate:true});
    expire();
    expect((await get()).canGenerate).toBe(false);
    set({status:'canceled'});
    await deliver('evt5', 'customer.subscription.deleted');
    expect(await get()).toMatchObject({status:'canceled',canCheckout:true,canGenerate:false});
  });

  it('sends no AI request before entitlement or beyond the allowance, while manual review remains available', async () => {
    const { post, get, ai, deliver, set } = await fixture();
    const created = await post('/api/consultations', {
      patient:{nom:'Fictif',prenom:null,date_naissance:null}, consultationDate:'2026-10-12',
      consultationType:'assessment',transcript:'Observations fictives',
    });
    const base = '/api/consultations/' + created.json().id;
    expect((await post(base + '/structure',{expectedRevision:1})).statusCode).toBe(402);
    expect(ai).not.toHaveBeenCalled();
    await post('/api/billing/checkout');
    set();
    await deliver('evt1','invoice.paid');
    expect((await post(base+'/structure',{expectedRevision:1})).statusCode).toBe(200);
    expect((await post(base+'/structure',{expectedRevision:2})).statusCode).toBe(429);
    expect(await get()).toMatchObject({canGenerate:false,generations:{used:1,limit:1}});
    expect(ai).toHaveBeenCalledTimes(1);
    set({status:'canceled'});
    await deliver('evt2','customer.subscription.deleted');
    const data = createEmptyMedicalReport();
    data.conclusion.synthese_clinique = 'Saisie manuelle';
    expect((await post(base+'/review',{expectedRevision:2,source:'manual',data})).statusCode).toBe(200);
  });
});
