/**
 * Booking-funnel analytics (trackBookingEvent and the funnel outcomes of
 * trackConversion) with a minimal fake browser: every step reaches the
 * dataLayer with the expected name and parameters, no personal data leaves,
 * a purchase is never sent twice (refresh / new tab / reopened link), UTM
 * attribution survives page loads, nothing runs without consent or without
 * pixel IDs, and re-renders don't repeat step views.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { CONSENT_VERSION, serializeConsent } from './consent';
import type { PublicAnalyticsConfig } from './server/config';

const base: PublicAnalyticsConfig = {
  vendorsEnabled: true,
  gtmId: 'GTM-TEST',
  ga4Id: 'G-TEST',
  ga4ServerSide: false,
  googleAds: { id: 'AW-1', labels: { booking: 'book' } },
  metaPixelId: '111',
  redditPixelId: null,
  pinterestTagId: null,
  tiktokPixelId: null,
  xPixelId: null,
  xEventIds: {},
  metaFunnelEvents: true,
  debug: false,
};

type Consent = { analytics: boolean; advertising: boolean } | null;
let posts: any[];
let local: Map<string, string>;
let session: Map<string, string>;

const storage = (m: Map<string, string>) => ({
  getItem: (k: string) => m.get(k) ?? null,
  setItem: (k: string, v: string) => void m.set(k, String(v)),
  removeItem: (k: string) => void m.delete(k),
});

/** A page load: same browser storage, fresh JS modules. */
function installDom(path: string, consent: Consent, search = '', referrer = '') {
  posts = [];
  const g = globalThis as any;
  g.window = g;
  g.location = { pathname: path, href: `https://zayro.studio${path}${search}`, search, hostname: 'zayro.studio', origin: 'https://zayro.studio', protocol: 'https:' };
  g.history = { state: null, replaceState: vi.fn() };
  g.document = {
    cookie: consent ? `zayro_consent=${encodeURIComponent(serializeConsent({ version: CONSENT_VERSION, consentId: 'bookingtestconsent000001', decidedAt: 1, ...consent }))}` : '',
    referrer,
    title: 'Book | ZAYRO',
    visibilityState: 'visible',
    head: { appendChild: () => undefined },
    getElementById: () => null,
    createElement: () => ({}),
    addEventListener: () => undefined,
  };
  g.addEventListener = () => undefined;
  g.localStorage = storage(local);
  g.sessionStorage = storage(session);
  Object.defineProperty(g, 'navigator', { value: { webdriver: false }, configurable: true });
  g.fetch = vi.fn(async (_url: string, init: any) => {
    posts.push(JSON.parse(init.body));
    return { ok: true };
  });
  delete g.dataLayer;
  delete g.gtag;
  g.fbq = vi.fn();
}

async function load(config: PublicAnalyticsConfig = base) {
  vi.resetModules();
  const tracker = await import('./browser/tracker');
  const booking = await import('./browser/booking');
  tracker.initAnalytics(config);
  if (tracker.readStoredConsent()) tracker.setConsent(tracker.readStoredConsent());
  return { tracker, booking };
}

const layer = () => ((globalThis as any).dataLayer ?? []).filter((e: any) => e && e.event && !/^gtm\./.test(e.event));
const names = () => layer().map((e: any) => e.event);
const svc = { booking_type: 'session' as const, service_id: 102, service_name: 'Podcast Pro', service_category: 'podcast' };

const purchase = (over: Record<string, unknown> = {}) => ({
  name: 'purchase_confirmed' as const,
  eventId: '6f1c2a3b-1111-5222-8333-444455556666',
  transactionId: '6f1c2a3b-1111-5222-8333-444455556666',
  bookingRef: '0a1b2c3d-4444-5555-8666-777788889999',
  valueCents: 54450,
  taxCents: 4450,
  currency: 'USD' as const,
  items: [{ id: 'service_102', name: 'Podcast Pro', category: 'podcast', quantity: 2, priceCents: 25000 }],
  ga4ServerSide: false,
  ...over,
});

describe('booking funnel analytics', () => {
  beforeEach(() => {
    local = new Map();
    session = new Map();
  });

  it('sends every step of the real funnel to the dataLayer with step names, numbers and booking details', async () => {
    installDom('/booking', { analytics: true, advertising: false });
    const { booking: b, tracker: t } = await load();
    const steps = b.createStepViewTracker();
    b.trackBookingStarted({ entry: 'booking_page' });
    steps.view('service');
    b.trackBookingEvent('booking_service_selected', svc);
    steps.view('room', svc);
    b.trackBookingEvent('booking_room_selected', { ...svc, room_id: 3, room_name: 'Sofa Lounge' });
    steps.view('date_time', svc);
    b.trackBookingEvent('booking_duration_selected', { ...svc, duration: 120, hours: 2 });
    b.trackBookingEvent('booking_date_selected', { ...svc, selected_date: '2026-12-12', days_ahead: 11, duration: 120 });
    b.trackBookingEvent('booking_time_selected', { ...svc, selected_date: '2026-12-12', selected_time: '14:00', duration: 120 });
    steps.view('addons', svc);
    b.trackBookingEvent('booking_addon_selected', { ...svc, addon_id: 7, addon_name: 'Extra Camera Angle', quantity: 1 });
    b.trackBookingEvent('booking_addon_removed', { ...svc, addon_id: 7, addon_name: 'Extra Camera Angle', quantity: 0 });
    b.trackBookingEvent('booking_addons_completed', { ...svc, addons_count: 0 });
    steps.view('customer_details', svc);
    b.trackBookingEvent('customer_details_completed', { ...svc, value: 544.5, booking_total: 544.5 });
    steps.view('payment', { ...svc, value: 544.5 });
    b.trackBookingEvent('booking_step_back', { ...svc, from_step: 'payment', to_step: 'customer_details' });
    t.trackConversion({ ...purchase(), name: 'checkout_created', eventId: 'aaaaaaaa-1111-5222-8333-444455556666', transactionId: null }, { booking_type: 'session', service_name: 'Podcast Pro' });

    expect(names()).toEqual([
      'booking_started',
      'booking_step_viewed',
      'booking_service_selected',
      'booking_step_viewed',
      'booking_room_selected',
      'booking_step_viewed',
      'booking_duration_selected',
      'booking_date_selected',
      'booking_time_selected',
      'booking_step_viewed',
      'booking_addon_selected',
      'booking_addon_removed',
      'booking_addons_completed',
      'booking_step_viewed',
      'customer_details_completed',
      'booking_step_viewed',
      'booking_step_back',
      'begin_checkout',
    ]);
    const views = layer().filter((e: any) => e.event === 'booking_step_viewed');
    expect(views.map((e: any) => [e.step_name, e.step_number])).toEqual([
      ['service', 1],
      ['room', 2],
      ['date_time', 3],
      ['addons', 4],
      ['customer_details', 5],
      ['payment', 6],
    ]);
    for (const e of layer()) expect(e, e.event).toMatchObject({ studio_name: 'Zayro Studio', page_path: '/booking' });
    for (const e of layer()) expect(typeof e.event_id, e.event).toBe('string');
    expect(layer().find((e: any) => e.event === 'booking_time_selected')).toMatchObject({ service_id: 102, service_name: 'Podcast Pro', selected_date: '2026-12-12', selected_time: '14:00', duration: 120 });
    expect(layer().find((e: any) => e.event === 'booking_room_selected')).toMatchObject({ room_id: 3, room_name: 'Sofa Lounge' });
    expect(layer().find((e: any) => e.event === 'customer_details_completed')).toMatchObject({ value: 544.5, currency: 'USD' });
    expect(layer().find((e: any) => e.event === 'begin_checkout')).toMatchObject({ value: 544.5, currency: 'USD', studio_name: 'Zayro Studio', booking_id: purchase().bookingRef, service_name: 'Podcast Pro' });
    // The old generic step event is gone, and first-party copies never produce extra vendor events.
    expect(names()).not.toContain('booking_step_completed');
    expect(names()).not.toContain('select_item');
    // First-party analytics (admin funnel) still gets its established events.
    t.flush(false);
    const fp = posts.flatMap((p) => p.events ?? []).map((e: any) => e.name);
    expect(fp).toEqual(expect.arrayContaining(['booking_started', 'service_selected', 'setup_selected', 'date_selected', 'time_selected', 'extras_reached', 'extra_added', 'details_started', 'hold_created']));
  });

  it('never sends personal data: unknown keys are dropped, emails and phone numbers are removed', async () => {
    installDom('/booking', { analytics: true, advertising: true });
    const { booking: b } = await load();
    const sent = b.trackBookingEvent('booking_room_selected', {
      ...svc,
      room_name: 'ada@example.com',
      service_name: '+1 (212) 555-0100',
      reason: 'call 2125550100',
      // @ts-expect-error — not a funnel parameter
      email: 'ada@example.com',
      first_name: 'Ada',
      phone: '+1 212 555 0100',
      notes: 'private',
      hold_id: 'hold-secret',
    });
    expect(sent).not.toBeNull();
    const json = JSON.stringify(layer()) + JSON.stringify((globalThis as any).fbq.mock.calls);
    expect(json).not.toMatch(/@|555|Ada|private|hold-secret|first_name|"email"|"phone"|notes/);
    expect(layer()[0]).toMatchObject({ event: 'booking_room_selected', service_id: 102 });
  });

  it('purchase, payment_success and booking_completed fire once: not again on refresh, in a new tab or when the link is reopened', async () => {
    installDom('/booking/success', { analytics: true, advertising: true });
    let { tracker: t } = await load();
    t.trackConversion(purchase(), { booking_type: 'session', service_name: 'Podcast Pro', duration: 120, selected_date: '2026-12-12', selected_time: '14:00' });
    t.trackConversion(purchase()); // second poll on the same page
    expect(names()).toEqual(['purchase', 'payment_success', 'booking_completed']);
    const p = layer()[0];
    expect(p).toMatchObject({ transaction_id: purchase().transactionId, event_id: purchase().eventId, value: 544.5, booking_total: 544.5, currency: 'USD', booking_id: purchase().bookingRef, studio_name: 'Zayro Studio', service_name: 'Podcast Pro', duration: 120 });
    const purchases = () => (globalThis as any).fbq.mock.calls.filter((c: any[]) => c[0] === 'track' && c[1] === 'Purchase');
    expect(purchases()).toHaveLength(1);

    // Refresh (same tab) and a brand-new tab (new sessionStorage, same localStorage).
    for (const newTab of [false, true]) {
      if (newTab) session = new Map();
      installDom('/booking/success', { analytics: true, advertising: true });
      ({ tracker: t } = await load());
      t.trackConversion(purchase());
      expect(layer(), `newTab=${newTab}`).toEqual([]);
      expect((globalThis as any).fbq).not.toHaveBeenCalledWith('track', 'Purchase', expect.anything(), expect.anything());
    }
  });

  it('free bookings complete without a payment: booking_completed only', async () => {
    installDom('/booking/success', { analytics: true, advertising: false });
    const { tracker: t } = await load();
    t.trackConversion(purchase({ name: 'tour_confirmed', eventId: 'bbbbbbbb-1111-5222-8333-444455556666', transactionId: null, valueCents: 0, taxCents: 0, items: [] }));
    expect(names()).toEqual(['studio_tour_confirmed', 'booking_completed']);
    expect(layer()[1]).toMatchObject({ booking_type: 'tour', value: 0 });
  });

  it('keeps UTM and click IDs from the landing page through later page loads (click IDs only with advertising consent)', async () => {
    installDom('/', { analytics: true, advertising: true }, '?utm_source=facebook&utm_medium=paid_social&utm_campaign=spring_promo&utm_content=video_15s&fbclid=IwAR0abc123&gclid=Cj0KCQabc');
    await load();
    // Later: the booking page, opened directly (no parameters).
    installDom('/booking', { analytics: true, advertising: true });
    let { booking: b } = await load();
    b.trackBookingEvent('booking_service_selected', svc);
    expect(layer()[0]).toMatchObject({ source: 'facebook', medium: 'paid_social', campaign: 'spring_promo', content: 'video_15s', fbclid: 'IwAR0abc123', gclid: 'Cj0KCQabc', landing_page: '/' });

    // Advertising consent withdrawn: campaign stays, click IDs are gone.
    installDom('/booking', { analytics: true, advertising: false });
    ({ booking: b } = await load());
    b.trackBookingEvent('booking_service_selected', svc);
    expect(layer()[0]).toMatchObject({ source: 'facebook', campaign: 'spring_promo' });
    expect(layer()[0].gclid).toBeUndefined();
    expect(layer()[0].fbclid).toBeUndefined();
    expect(local.get('zayro_attribution_v1') ?? '').not.toMatch(/gclid|fbclid|IwAR0/);

    // A direct visit does not overwrite the campaign; a new ad click does.
    installDom('/pricing', { analytics: true, advertising: false }, '?utm_source=google&utm_medium=cpc&utm_campaign=brand');
    await load();
    installDom('/booking', { analytics: true, advertising: false });
    ({ booking: b } = await load());
    b.trackBookingEvent('booking_service_selected', svc);
    expect(layer()[0]).toMatchObject({ source: 'google', medium: 'cpc', campaign: 'brand' });
  });

  it('without consent: nothing reaches the dataLayer or Meta, and nothing is stored', async () => {
    installDom('/', null, '?utm_source=facebook&fbclid=IwAR0abc123');
    const { booking: b, tracker: t } = await load();
    b.trackBookingStarted({ entry: 'cta' });
    b.trackBookingEvent('booking_room_selected', { ...svc, room_name: 'Sofa Lounge' });
    t.trackConversion(purchase());
    expect(layer()).toEqual([]);
    expect((globalThis as any).fbq).not.toHaveBeenCalled();
    expect(local.get('zayro_attribution_v1')).toBeUndefined();
  });

  it('Meta funnel events need Advertising consent; analytics-only visitors get GA4 / GTM events only', async () => {
    installDom('/booking', { analytics: true, advertising: false });
    let { booking: b } = await load();
    b.trackBookingEvent('booking_room_selected', { ...svc, room_name: 'Sofa Lounge' });
    expect(names()).toEqual(['booking_room_selected']);
    expect((globalThis as any).fbq).not.toHaveBeenCalled();

    installDom('/booking', { analytics: true, advertising: true });
    ({ booking: b } = await load());
    const sent = b.trackBookingEvent('booking_room_selected', { ...svc, room_name: 'Sofa Lounge' });
    expect((globalThis as any).fbq).toHaveBeenCalledWith('trackCustom', 'BookingRoomSelected', expect.objectContaining({ room: 'Sofa Lounge' }), { eventID: sent!.event_id });

    // Provider switch: Meta funnel events off, everything else unchanged.
    installDom('/booking', { analytics: true, advertising: true });
    ({ booking: b } = await load({ ...base, metaFunnelEvents: false }));
    b.trackBookingEvent('booking_room_selected', { ...svc, room_name: 'Sofa Lounge' });
    expect((globalThis as any).fbq).not.toHaveBeenCalledWith('trackCustom', expect.anything(), expect.anything(), expect.anything());
    expect(names()).toEqual(['booking_room_selected']);
  });

  it('works safely with no pixel or tag IDs configured (and with vendors switched off)', async () => {
    for (const cfg of [
      { ...base, gtmId: null, ga4Id: null, metaPixelId: null, googleAds: null },
      { ...base, vendorsEnabled: false, gtmId: null, ga4Id: null, metaPixelId: null, googleAds: null },
    ]) {
      installDom('/booking', { analytics: true, advertising: true });
      delete (globalThis as any).fbq;
      const { booking: b, tracker: t } = await load(cfg);
      expect(() => {
        b.trackBookingStarted({ entry: 'booking_page' });
        b.trackBookingEvent('booking_time_selected', { ...svc, selected_time: '14:00' });
        t.trackConversion(purchase());
      }).not.toThrow();
      expect(layer()).toEqual([]);
    }
  });

  it('re-renders never repeat a step view; leaving and re-opening a step counts again', async () => {
    installDom('/booking', { analytics: true, advertising: false });
    const { booking: b } = await load();
    const steps = b.createStepViewTracker();
    // Strict Mode double effect + many re-renders on the same step.
    for (let i = 0; i < 5; i++) steps.view('date_time', svc);
    steps.view(null); // setup screen still loading: nothing, and no reset
    steps.view('date_time', svc);
    expect(names()).toEqual(['booking_step_viewed']);
    steps.view('addons', svc);
    steps.view('date_time', svc); // back to the time screen
    expect(layer().map((e: any) => e.step_name)).toEqual(['date_time', 'addons', 'date_time']);
  });

  it('booking_started once per attempt (CTA click, then the booking page), again after a completed booking', async () => {
    installDom('/', { analytics: true, advertising: false });
    let { booking: b } = await load();
    b.trackBookingStarted({ entry: 'cta', button_location: 'header' });
    installDom('/booking', { analytics: true, advertising: false });
    ({ booking: b } = await load());
    b.trackBookingStarted({ entry: 'booking_page' });
    expect(layer()).toEqual([]);
    b.resetBookingStarted();
    b.trackBookingStarted({ entry: 'booking_page' });
    expect(names()).toEqual(['booking_started']);
  });

  it('payment_cancelled / payment_failed are sent once per checkout, even if the page is reloaded', async () => {
    installDom('/booking/cancel', { analytics: true, advertising: false });
    let { booking: b } = await load();
    b.trackBookingEventOnce('payment_cancelled_hold1', 'payment_cancelled', { reason: 'left_checkout' });
    installDom('/booking/cancel', { analytics: true, advertising: false });
    ({ booking: b } = await load());
    b.trackBookingEventOnce('payment_cancelled_hold1', 'payment_cancelled', { reason: 'left_checkout' });
    expect(layer()).toEqual([]);
    b.trackBookingEventOnce('payment_failed_cs1', 'payment_failed', { reason: 'not_paid' });
    expect(names()).toEqual(['payment_failed']);
  });
});

describe('provider switches', () => {
  it('ANALYTICS_DISABLED_PROVIDERS turns single providers off (browser and server) and keeps the rest', async () => {
    const env = process.env as Record<string, string | undefined>;
    const keep = { ...env };
    try {
      Object.assign(env, {
        NODE_ENV: 'production',
        VERCEL_ENV: 'production',
        ANALYTICS_VENDORS_ENABLED: '1',
        NEXT_PUBLIC_GTM_CONTAINER_ID: 'GTM-TEST',
        NEXT_PUBLIC_GA4_MEASUREMENT_ID: 'G-TEST',
        NEXT_PUBLIC_META_PIXEL_ID: '1234567890',
        META_CONVERSIONS_API_TOKEN: 'x',
        NEXT_PUBLIC_TIKTOK_PIXEL_ID: 'C3',
        ANALYTICS_DISABLED_PROVIDERS: 'meta, tiktok',
      });
      delete env.VITEST;
      vi.resetModules();
      const { publicAnalyticsConfig, serverDestinationActive } = await import('./server/config');
      const cfg = publicAnalyticsConfig();
      expect(cfg).toMatchObject({ vendorsEnabled: true, gtmId: 'GTM-TEST', ga4Id: 'G-TEST', metaPixelId: null, tiktokPixelId: null, metaFunnelEvents: false });
      expect(serverDestinationActive('meta_capi')).toBe(false);
      env.ANALYTICS_DISABLED_PROVIDERS = 'meta_funnel';
      expect(publicAnalyticsConfig()).toMatchObject({ metaPixelId: '1234567890', metaFunnelEvents: false });
      env.ANALYTICS_DISABLED_PROVIDERS = '';
      expect(publicAnalyticsConfig()).toMatchObject({ metaPixelId: '1234567890', metaFunnelEvents: true });
    } finally {
      for (const k of Object.keys(env)) if (!(k in keep)) delete env[k];
      Object.assign(env, keep);
    }
  });
});
