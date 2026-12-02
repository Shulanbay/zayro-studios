/**
 * The typed browser analytics API. UI code calls trackEvent() /
 * trackConversion() and never touches dataLayer, gtag, fbq, rdt, pintrk or
 * ttq directly. Adapters:
 *   - firstParty: batches events to /api/analytics/collect (keepalive);
 *   - dataLayer: GTM / gtag events with GA4 names (Analytics consent);
 *   - pixels: Meta, Reddit, Pinterest, TikTok, X (Advertising consent).
 *
 * Never sent anywhere: names, emails, phones, notes, guest details, Stripe
 * IDs, booking references, Manage Booking tokens. Admin, API and Manage
 * Booking pages are never tracked.
 */
import type { PublicAnalyticsConfig } from '../server/config';
import type { ConversionPayload } from '../server/hooks';
import { captureFromUrl, isTrackablePath, looksLikePii, sanitizePageUrl, sanitizePath, stripClickIds, type CapturedTouch } from '../attribution';
import { PLATFORM_EVENTS, type BrowserEventName, type Destination } from '../catalog';
import { CONSENT_COOKIE, applyGpc, consentModeSignals, currentConsent, type ConsentState } from '../consent';
import { ensureGtag, loadAdvertisingTags, loadGoogleTag, vendorWindow } from './vendors';
import { currentAttribution, rememberTouch } from './attributionStore';
import type { BookingEventParams } from './booking';

interface QueuedEvent {
  name: BrowserEventName;
  eventId: string;
  occurredAt: number;
  path: string;
  properties: Record<string, unknown>;
}

const state: {
  config: PublicAnalyticsConfig | null;
  consent: ConsentState | null;
  queue: QueuedEvent[];
  touch: CapturedTouch | null;
  touchSent: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  urlCleaned: boolean;
  listeners: Set<(c: ConsentState | null) => void>;
} = { config: null, consent: null, queue: [], touch: null, touchSent: false, timer: null, urlCleaned: false, listeners: new Set() };

function uuid(): string {
  try {
    return crypto.randomUUID();
  } catch {
    // Fallback for very old browsers: v4 layout from getRandomValues.
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }
}

function readCookie(name: string): string | null {
  try {
    const hit = document.cookie.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${name}=`));
    return hit ? hit.slice(name.length + 1) : null;
  } catch {
    return null;
  }
}

/** Global Privacy Control signal from the browser (an opt-out of advertising). */
export function browserGpc(): boolean {
  return typeof navigator !== 'undefined' && (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
}

export function readStoredConsent(): ConsentState | null {
  return applyGpc(currentConsent(readCookie(CONSENT_COOKIE)), browserGpc());
}

export function getConsent(): ConsentState | null {
  return state.consent;
}

export function onConsentChange(fn: (c: ConsentState | null) => void): () => void {
  state.listeners.add(fn);
  return () => state.listeners.delete(fn);
}

const path = () => (typeof location === 'undefined' ? '/' : location.pathname);
const trackable = () => typeof window !== 'undefined' && isTrackablePath(path());
const googleOn = () => !!state.config?.vendorsEnabled && !!state.consent?.analytics && !!(state.config.gtmId || state.config.ga4Id);
const adsOn = () => !!state.config?.vendorsEnabled && !!state.consent?.advertising;

/** GTM / GA4 may receive events now (vendors on, a Google tag configured, Analytics consent, trackable page). */
export const googleAllowed = () => trackable() && googleOn();
/** Advertising pixels may receive events now (vendors on, Advertising consent, trackable page). */
export const adsAllowed = () => trackable() && adsOn();
export const trackerConfig = () => state.config;

/** Called once by the provider, before any event. */
export function initAnalytics(config: PublicAnalyticsConfig) {
  if (state.config) return;
  state.config = config;
  state.consent = readStoredConsent();
  try {
    state.touch = captureFromUrl(location.href, document.referrer || null, location.hostname);
  } catch {
    state.touch = null;
  }
  rememberTouch(state.touch, state.consent);
  applyVendors();
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', () => flush(true));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flush(true);
    });
  }
}

/** Consent changed (banner / preferences): update Consent Mode, load allowed tags, clean the URL. */
export function setConsent(next: ConsentState | null) {
  next = applyGpc(next, browserGpc());
  state.consent = next;
  rememberTouch(state.touch, next);
  const w = vendorWindow();
  ensureGtag(w)('consent', 'update', consentModeSignals(next));
  applyVendors();
  state.listeners.forEach((fn) => fn(next));
  flush(false);
}

function applyVendors() {
  const c = state.config;
  if (!c || !trackable()) return;
  if (c.vendorsEnabled && state.consent) {
    loadGoogleTag(c, state.consent);
    if (state.consent.advertising) loadAdvertisingTags(c);
  }
  cleanUrlSoon();
}

/**
 * After click IDs are captured (and, with Advertising consent, after the
 * pixels had a moment to read them), remove them from the visible URL so
 * they aren't bookmarked, shared or copied into other links.
 */
function cleanUrlSoon() {
  if (state.urlCleaned || !state.consent) return;
  const delay = state.consent.advertising ? 2500 : 0;
  setTimeout(() => {
    try {
      const next = stripClickIds(location.href);
      if (next) history.replaceState(history.state, '', next);
      state.urlCleaned = true;
    } catch {
      // ignore
    }
  }, delay);
}

function vendorIds(): Record<string, string> {
  const out: Record<string, string> = {};
  const c = state.consent;
  if (!c) return out;
  const add = (k: string, cookie: string) => {
    const v = readCookie(cookie);
    if (v && /^[A-Za-z0-9._~-]{1,600}$/.test(v)) out[k] = v;
  };
  if (c.analytics) add('ga', '_ga');
  if (c.advertising) {
    add('fbp', '_fbp');
    add('fbc', '_fbc');
    add('ttp', '_ttp');
    add('epik', '_epik');
    add('rdt', '_rdt_uuid');
  }
  return out;
}

function schedule() {
  if (state.timer) return;
  state.timer = setTimeout(() => flush(false), 800);
}

/** Sends queued first-party events. Fails silently: analytics never affects the page. */
export function flush(unloading: boolean, dispatch?: { eventId: string; destinations: Destination[] }) {
  if (state.timer) {
    clearTimeout(state.timer);
    state.timer = null;
  }
  if (!state.queue.length && !dispatch) return;
  // Until the visitor chooses, hold events so the landing page can be linked to the
  // session if they accept; if they leave first, send them without any identifier.
  if (!state.consent && !unloading && !dispatch) return;
  const events = state.queue.splice(0, 20);
  const consented = !!state.consent?.analytics;
  const body: Record<string, unknown> = { events, automated: !!(navigator as Navigator & { webdriver?: boolean }).webdriver || undefined };
  if (consented && !state.touchSent && state.touch) {
    const t = state.touch;
    body.touch = {
      utm: t.utm,
      clickIds: state.consent?.advertising ? t.clickIds : {},
      landingPath: t.landingPath,
      referrer: t.referrerHost ? `https://${t.referrerHost}/` : null,
    };
    state.touchSent = true;
  }
  if (consented) body.vendorIds = vendorIds();
  if (dispatch) body.dispatch = dispatch;
  const json = JSON.stringify(body);
  try {
    if (unloading && navigator.sendBeacon) navigator.sendBeacon('/api/analytics/collect', new Blob([json], { type: 'application/json' }));
    else void fetch('/api/analytics/collect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: json, keepalive: true, credentials: 'same-origin' }).catch(() => undefined);
  } catch {
    // ignore
  }
  if (state.queue.length) schedule();
}

/** One event to GTM (dataLayer) or, without GTM, to GA4 via gtag. Gated by Analytics consent. */
export function pushToGoogle(event: string, params: Record<string, unknown>) {
  pushDataLayer(event, params);
}

function pushDataLayer(event: string, params: Record<string, unknown>) {
  if (!googleOn()) return;
  const w = vendorWindow();
  if (state.config?.gtmId) {
    w.dataLayer = w.dataLayer || [];
    w.dataLayer.push({ event, ...params });
  } else {
    ensureGtag(w)('event', event, params);
  }
}

/**
 * One browser event. Unknown names don't compile; properties are validated
 * again on the server. Booking-flow steps reach GTM / GA4 / pixels through
 * trackBookingEvent() (browser/booking.ts), so here they are first-party only.
 */
export function trackEvent(name: BrowserEventName, properties: Record<string, unknown> = {}, opts: { vendors?: boolean } = {}) {
  if (!trackable()) return;
  const eventId = uuid();
  state.queue.push({ name, eventId, occurredAt: Date.now(), path: sanitizePath(path()) ?? '/', properties });
  schedule();
  if (opts.vendors === false || BOOKING_LAYER_EVENTS.has(name)) return;

  if (name === 'page_view') return vendorPageView(eventId, { ga4: true, ads: true });
  const map = PLATFORM_EVENTS[name];
  const pageParams = { page_path: sanitizePath(path()) ?? '/', page_title: document.title.slice(0, 120) };
  if (map?.ga4) pushDataLayer(map.ga4, { event_id: eventId, ...pageParams, ...properties });
  if (adsOn()) {
    const w = vendorWindow();
    const content = { content_category: properties.category, content_name: properties.service_name };
    try {
      if (map?.meta === 'ViewContent') {
        if (state.config?.metaPixelId) w.fbq?.('track', 'ViewContent', content, { eventID: eventId });
        if (state.config?.redditPixelId) w.rdt?.('track', 'ViewContent', { conversionId: eventId });
        if (state.config?.pinterestTagId) w.pintrk?.('track', 'viewcategory', { event_id: eventId });
        if (state.config?.tiktokPixelId) w.ttq?.track?.('ViewContent', {}, { event_id: eventId });
        const xId = state.config?.xEventIds?.view_content;
        if (state.config?.xPixelId && xId) w.twq?.('event', xId, { conversion_id: eventId });
      }
      // Contact / click events: standard non-purchase events on platforms that have one.
      if (map?.meta && map.meta !== 'ViewContent' && map.meta !== 'PageView' && state.config?.metaPixelId) w.fbq?.('track', map.meta, {}, { eventID: eventId });
      if (map?.tiktok && map.tiktok !== 'ViewContent' && map.tiktok !== 'PageView' && state.config?.tiktokPixelId && isBrowserEventTikTok(map.tiktok)) w.ttq?.track?.(map.tiktok, {}, { event_id: eventId });
    } catch {
      // a vendor script error never breaks the page
    }
  }
}

/** Booking-flow events whose vendor copy (GTM / GA4 / pixels) is sent by trackBookingEvent() with richer, PII-free parameters. */
const BOOKING_LAYER_EVENTS = new Set<BrowserEventName>([
  'booking_started',
  'service_selected',
  'setup_selected',
  'date_selected',
  'time_selected',
  'extras_reached',
  'extra_added',
  'details_started',
  'hold_created',
  'tour_booking_started',
  'tour_date_selected',
  'tour_details_submitted',
]);

/** TikTok events the browser may send for clicks (never the conversion events, which come from trackConversion). */
function isBrowserEventTikTok(name: string): boolean {
  return name === 'ClickButton' || name === 'Contact';
}

/** GA4 + pixel page view for the current route (once per navigation). */
function vendorPageView(eventId: string, which: { ga4: boolean; ads: boolean }) {
  if (which.ga4) pushDataLayer('page_view', { event_id: eventId, page_path: sanitizePath(path()), page_location: sanitizePageUrl(location.href, location.origin), page_title: document.title.slice(0, 120) });
  if (!which.ads || !adsOn()) return;
  const w = vendorWindow();
  try {
    if (state.config?.metaPixelId) w.fbq?.('track', 'PageView', {}, { eventID: eventId });
    if (state.config?.redditPixelId) w.rdt?.('track', 'PageVisit', { conversionId: eventId });
    if (state.config?.pinterestTagId) w.pintrk?.('page');
    if (state.config?.tiktokPixelId) w.ttq?.page?.();
    const xId = state.config?.xEventIds?.page_view;
    if (state.config?.xPixelId && xId) w.twq?.('event', xId, { conversion_id: eventId });
  } catch {
    // ignore vendor errors
  }
}

/** After consent is granted on a page: the tags that just became allowed see this page view. */
export function replayPageViewToVendors() {
  if (!trackable()) return;
  vendorPageView(uuid(), { ga4: true, ads: true });
}

export const STUDIO_NAME = 'Zayro Studio';

/** Fields every booking-funnel event carries: studio, page and campaign attribution (as far as consent allows). */
export function funnelCommon() {
  return { studio_name: STUDIO_NAME, page_path: sanitizePath(path()) ?? '/', ...currentAttribution(state.consent) };
}

const SENT_CONVERSIONS_KEY = 'zayro_sent_conversions';

/**
 * Conversions already mirrored from this browser. Kept in localStorage (last
 * 100 event IDs), so a refresh, the back button, a second tab or reopening
 * the confirmation link never sends the same purchase twice; sessionStorage
 * is the fallback when localStorage is blocked.
 */
function alreadySent(eventId: string): boolean {
  try {
    const list = JSON.parse(localStorage.getItem(SENT_CONVERSIONS_KEY) || '[]') as string[];
    if (Array.isArray(list) && list.includes(eventId)) return true;
  } catch {
    // ignore
  }
  try {
    return !!sessionStorage.getItem(`zayro_conv_${eventId}`);
  } catch {
    return false;
  }
}

function markSent(eventId: string) {
  try {
    const raw = JSON.parse(localStorage.getItem(SENT_CONVERSIONS_KEY) || '[]');
    const list = Array.isArray(raw) ? (raw as string[]).filter((x) => typeof x === 'string') : [];
    list.push(eventId);
    localStorage.setItem(SENT_CONVERSIONS_KEY, JSON.stringify(list.slice(-100)));
  } catch {
    // ignore
  }
  try {
    sessionStorage.setItem(`zayro_conv_${eventId}`, '1');
  } catch {
    // ignore
  }
}

/** Funnel details the page knows about a confirmed booking (no personal data). */
export type ConversionContext = Pick<BookingEventParams, 'booking_type' | 'service_name' | 'service_category' | 'duration' | 'selected_date' | 'selected_time'>;

const CONTEXT_KEYS: (keyof ConversionContext)[] = ['booking_type', 'service_name', 'service_category', 'duration', 'selected_date', 'selected_time'];
function cleanContext(ctx: ConversionContext | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!ctx) return out;
  for (const k of CONTEXT_KEYS) {
    const v = ctx[k];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 100_000) out[k] = Math.round(v);
    else if (typeof v === 'string' && v && v.length <= 100 && !looksLikePii(v)) out[k] = v.replace(/[^\p{L}\p{N} _.:/&+()'#-]/gu, '');
  }
  return out;
}

/**
 * Mirrors a server-authoritative conversion to the browser tags with the
 * server's event ID, so each platform deduplicates browser + server copies
 * of the same conversion. Fires at most once per event ID per tab.
 */
export function trackConversion(c: ConversionPayload | null | undefined, context?: ConversionContext) {
  if (!c || !trackable() || !state.config?.vendorsEnabled) return;
  if (alreadySent(c.eventId)) return;
  markSent(c.eventId);
  const map = PLATFORM_EVENTS[c.name];
  const value = c.valueCents === null ? undefined : c.valueCents / 100;
  const currency = c.currency;
  const fired: Destination[] = [];
  const items = c.items.map((i) => ({ item_id: i.id, item_name: i.name, item_category: i.category, quantity: i.quantity, price: i.priceCents / 100 }));

  // GA4 via GTM / gtag — skipped for GA4 itself when the server sends it (Measurement Protocol).
  if (map?.ga4 && googleOn()) {
    const funnel = { ...funnelCommon(), ...cleanContext(context), ...(c.bookingRef ? { booking_id: c.bookingRef } : {}) };
    const params: Record<string, unknown> = { event_id: c.eventId, value, currency, ...funnel };
    if (c.name === 'purchase_confirmed') Object.assign(params, { transaction_id: c.transactionId, booking_total: value, tax: c.taxCents === null ? undefined : c.taxCents / 100, affiliation: 'ZAYRO Studios', items });
    pushDataLayer(c.ga4ServerSide ? 'zayro_conversion' : map.ga4, { ...params, conversion_name: c.name });
    // Funnel outcomes, only for server-confirmed bookings (never on page load alone).
    if (c.name === 'purchase_confirmed') {
      pushDataLayer('payment_success', { event_id: `${c.eventId}:payment_success`, transaction_id: c.transactionId, value, currency, ...funnel });
    }
    if (c.name === 'purchase_confirmed' || c.name === 'booking_confirmed' || c.name === 'tour_confirmed') {
      pushDataLayer('booking_completed', { event_id: `${c.eventId}:booking_completed`, transaction_id: c.transactionId ?? undefined, value: value ?? 0, currency, booking_type: c.name === 'tour_confirmed' ? 'tour' : 'session', ...funnel });
    }
  }
  if (adsOn()) {
    const w = vendorWindow();
    const cfg = state.config!;
    try {
      const label = map?.googleAds ? cfg.googleAds?.labels[map.googleAds] : undefined;
      // With GTM, Google Ads conversion tags live in GTM (trigger on the dataLayer event); the site sends them only in direct gtag mode.
      if (label && cfg.googleAds && !cfg.gtmId) {
        ensureGtag(w)('event', 'conversion', { send_to: `${cfg.googleAds.id}/${label}`, value, currency, transaction_id: c.transactionId ?? c.eventId });
        fired.push('google_ads');
      }
      if (cfg.metaPixelId && map?.meta && w.fbq) {
        w.fbq('track', map.meta, { value, currency, content_ids: c.items.map((i) => i.id), content_type: c.items.length ? 'product' : undefined, num_items: c.items.length || undefined }, { eventID: c.eventId });
        fired.push('meta_pixel');
      }
      if (cfg.redditPixelId && map?.reddit && w.rdt) {
        const [type, custom] = map.reddit.startsWith('Custom:') ? ['Custom', map.reddit.slice(7)] : [map.reddit, undefined];
        w.rdt('track', type, { conversionId: c.eventId, value, currency, itemCount: c.items.reduce((n, i) => n + i.quantity, 0) || undefined, products: c.items.map((i) => ({ id: i.id, name: i.name, category: i.category })), ...(custom ? { customEventName: custom } : {}) });
        fired.push('reddit_pixel');
      }
      if (cfg.pinterestTagId && map?.pinterest && w.pintrk) {
        const ev = map.pinterest.startsWith('custom') ? 'custom' : map.pinterest;
        w.pintrk('track', ev, { event_id: c.eventId, value, currency, order_quantity: c.items.reduce((n, i) => n + i.quantity, 0) || undefined, order_id: c.name === 'purchase_confirmed' ? c.transactionId : undefined });
        fired.push('pinterest_tag');
      }
      if (cfg.tiktokPixelId && map?.tiktok && w.ttq?.track) {
        w.ttq.track(map.tiktok, { value, currency, content_type: c.items.length ? 'product' : undefined, contents: c.items.map((i) => ({ content_id: i.id, content_name: i.name, quantity: i.quantity, price: i.priceCents / 100 })) }, { event_id: c.eventId });
        fired.push('tiktok_pixel');
      }
      const xEvent = map?.x ? cfg.xEventIds?.[map.x] : undefined;
      if (cfg.xPixelId && xEvent && w.twq) {
        // conversion_id = the server's event ID, so X deduplicates pixel + Conversion API.
        w.twq('event', xEvent, { value, currency, conversion_id: c.eventId, contents: c.items.map((i) => ({ content_id: i.id, content_name: i.name, content_type: i.category, content_price: i.priceCents / 100, num_items: i.quantity })) });
        fired.push('x_pixel');
      }
    } catch {
      // ignore vendor errors
    }
  }
  if (fired.length) flush(false, { eventId: c.eventId, destinations: fired });
}

/** Test helper: reset module state. */
export function __resetTracker() {
  state.config = null;
  state.consent = null;
  state.queue = [];
  state.touch = null;
  state.touchSent = false;
  state.urlCleaned = false;
  if (state.timer) clearTimeout(state.timer);
  state.timer = null;
}

export function __trackerState() {
  return state;
}
