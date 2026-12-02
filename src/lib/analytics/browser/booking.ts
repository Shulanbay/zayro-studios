/**
 * Booking-funnel analytics: the one function the booking UI calls,
 * trackBookingEvent(). It fans out to
 *   - the dataLayer (GTM) or gtag (GA4 without GTM) — Analytics consent;
 *   - Meta Pixel custom events for a few funnel milestones — Advertising consent;
 *   - first-party analytics (the admin Analytics funnel) — consented visitors;
 * so components never call a vendor directly.
 *
 * Never in any payload: names, emails, phone numbers, notes, guest details,
 * hold IDs, Stripe IDs, raw booking IDs or Manage Booking tokens. Every key
 * is allowlisted and string values that look like an email or a phone
 * number are dropped.
 *
 * Conversions (begin_checkout, purchase) are NOT sent from here: they come
 * from the server (Checkout created / Stripe webhook) and are mirrored by
 * trackConversion() with the server's event ID. See docs/booking-funnel-analytics.md.
 */
import { looksLikePii } from '../attribution';
import { ANALYTICS_CATEGORIES, TOUR_FUNNEL_NAME, type BrowserEventName } from '../catalog';
import { adsAllowed, funnelCommon, googleAllowed, pushToGoogle, STUDIO_NAME, trackEvent, trackerConfig } from './tracker';

export { STUDIO_NAME };
import { vendorWindow } from './vendors';


/** The real Zayro booking steps, in order (steps a service doesn't have are skipped). */
export const BOOKING_STEPS = {
  service: 1,
  room: 2,
  date_time: 3,
  addons: 4,
  customer_details: 5,
  payment: 6,
} as const;
export type BookingStepName = keyof typeof BOOKING_STEPS;

/** Every booking-funnel event the UI may send. Conversions (begin_checkout, purchase) come from the server. */
export const BOOKING_EVENTS = [
  'booking_started',
  'booking_step_viewed',
  'booking_service_selected',
  'booking_room_selected',
  'booking_duration_selected',
  'booking_date_selected',
  'booking_time_selected',
  'booking_addon_selected',
  'booking_addon_removed',
  'booking_addons_completed',
  'customer_details_completed',
  'booking_step_back',
  'payment_failed',
  'payment_cancelled',
] as const;
export type BookingEventName = (typeof BOOKING_EVENTS)[number];

/** Events pushed together with a confirmed conversion (see trackConversion). */
export type BookingOutcomeEventName = 'payment_success' | 'booking_completed';

export type BookingType = 'session' | 'tour';

/** Parameters any booking event may carry. All optional; personal data is not representable. */
export interface BookingEventParams {
  booking_type?: BookingType;
  step_name?: BookingStepName;
  step_number?: number;
  from_step?: BookingStepName;
  to_step?: BookingStepName;
  entry?: 'cta' | 'booking_page' | 'deep_link';
  button_location?: string;
  service_id?: number;
  service_name?: string;
  service_category?: string;
  room_id?: number;
  room_name?: string;
  selected_date?: string;
  days_ahead?: number;
  selected_time?: string;
  /** Session length in minutes. */
  duration?: number;
  hours?: number;
  addon_id?: number;
  addon_name?: string;
  quantity?: number;
  addons_count?: number;
  value?: number;
  currency?: 'USD';
  booking_total?: number;
  reason?: string;
}

/** What one event looks like in the dataLayer (and in the debug log). */
export interface BookingDataLayerEvent extends BookingEventParams {
  event: BookingEventName | BookingOutcomeEventName | 'purchase' | 'begin_checkout';
  event_id: string;
  studio_name: string;
  page_path: string;
  booking_id?: string;
  transaction_id?: string;
  source?: string;
  medium?: string;
  campaign?: string;
  content?: string;
  term?: string;
  gclid?: string;
  gbraid?: string;
  wbraid?: string;
  fbclid?: string;
  ttclid?: string;
  rdt_cid?: string;
  epik?: string;
  twclid?: string;
}

const STRING_KEYS = new Set<keyof BookingEventParams>(['booking_type', 'step_name', 'from_step', 'to_step', 'entry', 'button_location', 'service_name', 'service_category', 'room_name', 'selected_date', 'selected_time', 'addon_name', 'currency', 'reason']);
const NUMBER_KEYS = new Set<keyof BookingEventParams>(['step_number', 'service_id', 'room_id', 'days_ahead', 'duration', 'hours', 'addon_id', 'quantity', 'addons_count', 'value', 'booking_total']);

/** Allowlist + bounds + PII guard. Anything else is dropped. */
export function cleanBookingParams(params: Record<string, unknown>): BookingEventParams {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    if (STRING_KEYS.has(k as keyof BookingEventParams)) {
      if (typeof v !== 'string') continue;
      const s = v.replace(/[^\p{L}\p{N} _.:/&+()'#-]/gu, '').trim().slice(0, 100);
      if (!s || looksLikePii(s) || /@/.test(v)) continue;
      out[k] = s;
    } else if (NUMBER_KEYS.has(k as keyof BookingEventParams)) {
      const n = typeof v === 'number' ? v : Number(v);
      if (!Number.isFinite(n) || n < 0 || n > 10_000_000) continue;
      out[k] = k === 'value' || k === 'booking_total' ? Math.round(n * 100) / 100 : Math.round(n);
    }
  }
  if ((out.value !== undefined || out.booking_total !== undefined) && !out.currency) out.currency = 'USD';
  return out as BookingEventParams;
}

function uuid(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`;
  }
}

/**
 * Debug mode: logs each event name and payload to the console, including
 * events held back by consent or switched-off vendors. On in development
 * (next dev) and when ANALYTICS_DEBUG=1 is set (preview); silent otherwise.
 */
export function analyticsDebugEnabled(): boolean {
  return trackerConfig()?.debug === true;
}

function debugLog(name: string, payload: unknown, sent: Record<string, boolean>) {
  if (!analyticsDebugEnabled()) return;
  try {
    // eslint-disable-next-line no-console
    console.debug(`[analytics] ${name}`, payload, sent);
  } catch {
    // ignore
  }
}

/** Common fields every funnel dataLayer event carries. */
export function funnelContext(): ReturnType<typeof funnelCommon> {
  return funnelCommon();
}

// ---------------------------------------------------------------------------
// Meta Pixel: custom events for a few milestones (audiences / funnel in
// Events Manager). Standard conversions (InitiateCheckout, Purchase) come
// from the server-confirmed conversions, never from here.
// ---------------------------------------------------------------------------

const META_MILESTONES: Partial<Record<BookingEventName, string>> = {
  booking_started: 'BookingStarted',
  booking_room_selected: 'BookingRoomSelected',
  booking_time_selected: 'BookingTimeSelected',
  customer_details_completed: 'BookingDetailsCompleted',
};

function metaParams(p: BookingEventParams) {
  return { content_category: p.service_category, content_name: p.service_name, room: p.room_name, step: p.step_name };
}

// ---------------------------------------------------------------------------
// First-party events (admin Analytics funnel): the established internal
// names and their strict property schemas. Tours use their own funnel.
// ---------------------------------------------------------------------------

const firstPartyStarted = new Set<BookingType>();

function firstParty(name: BookingEventName, p: BookingEventParams) {
  const category = p.service_category && (ANALYTICS_CATEGORIES as readonly string[]).includes(p.service_category) ? p.service_category : 'other';
  const send = (n: BrowserEventName, props: Record<string, unknown>) => {
    if (p.booking_type === 'tour') {
      const tourName = TOUR_FUNNEL_NAME[n];
      if (!tourName) return;
      trackEvent(tourName, n === 'date_selected' && typeof props.days_ahead === 'number' ? { days_ahead: props.days_ahead } : {}, { vendors: false });
      return;
    }
    trackEvent(n, props, { vendors: false });
  };
  switch (name) {
    case 'booking_service_selected': {
      const type = p.booking_type ?? 'session';
      if (!firstPartyStarted.has(type)) {
        firstPartyStarted.add(type);
        send('booking_started', type === 'tour' ? {} : { category, entry: p.entry === 'deep_link' ? 'deep_link' : 'booking_page' });
      }
      if (p.booking_type !== 'tour') send('service_selected', { service_id: p.service_id, service_name: p.service_name?.replace(/[^A-Za-z0-9 _.:/&+()'-]/g, '').slice(0, 80), category });
      return;
    }
    case 'booking_room_selected':
      return send('setup_selected', { service_id: p.service_id, setup_slug: p.room_name?.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || undefined });
    case 'booking_date_selected':
      return send('date_selected', { service_id: p.service_id, days_ahead: p.days_ahead });
    case 'booking_time_selected':
      return send('time_selected', { service_id: p.service_id, hour: p.selected_time ? Number(p.selected_time.slice(0, 2)) : undefined, hours: p.hours });
    case 'booking_addon_selected':
      return send('extra_added', { service_id: p.service_id, addon_id: p.addon_id, quantity: p.quantity });
    case 'booking_step_viewed':
      if (p.step_name === 'addons') return send('extras_reached', { service_id: p.service_id });
      if (p.step_name === 'customer_details') return send('details_started', { service_id: p.service_id, step: 5 });
      return;
    case 'customer_details_completed':
      return send('hold_created', { service_id: p.service_id, category });
    default:
      return;
  }
}

/**
 * One booking-funnel event. Safe to call anywhere: it never throws, never
 * blocks navigation and sends nothing that the visitor hasn't consented to.
 */
export function trackBookingEvent(name: BookingEventName, params: BookingEventParams = {}): BookingDataLayerEvent | null {
  try {
    const p = cleanBookingParams(params as Record<string, unknown>);
    if (name === 'booking_step_viewed' && p.step_name && !p.step_number) p.step_number = BOOKING_STEPS[p.step_name];
    const payload: BookingDataLayerEvent = { event: name, event_id: uuid(), ...funnelContext(), ...p };
    const google = googleAllowed();
    if (google) {
      const rest: Record<string, unknown> = { ...payload };
      delete rest.event;
      pushToGoogle(name, rest);
    }

    let meta = false;
    const cfg = trackerConfig();
    const metaName = META_MILESTONES[name];
    if (metaName && adsAllowed() && cfg?.metaPixelId && cfg.metaFunnelEvents !== false) {
      const w = vendorWindow();
      if (w.fbq) {
        w.fbq('trackCustom', metaName, metaParams(p), { eventID: payload.event_id });
        meta = true;
      }
    }
    firstParty(name, p);
    debugLog(name, payload, { dataLayer: google, meta });
    return payload;
  } catch {
    return null;
  }
}

/**
 * booking_step_viewed, once per actual opening of a step: calling view()
 * again for the step that is already open (re-renders, React Strict Mode's
 * double effects, unrelated state changes) sends nothing; moving to another
 * step and coming back counts as a new opening.
 */
export function createStepViewTracker() {
  let open: BookingStepName | null = null;
  return {
    view(step: BookingStepName | null, params: BookingEventParams = {}) {
      if (!step || step === open) return null;
      open = step;
      return trackBookingEvent('booking_step_viewed', { ...params, step_name: step, step_number: BOOKING_STEPS[step] });
    },
    get current() {
      return open;
    },
  };
}

// ---------------------------------------------------------------------------
// "booking_started": one per booking attempt (CTA click or opening /booking),
// shared across tabs of the same session; reset after a completed booking.
// ---------------------------------------------------------------------------

const STARTED_KEY = 'zayro_booking_started';

function session(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

let startedInMemory = false;

export function trackBookingStarted(params: BookingEventParams) {
  const s = session();
  try {
    if (startedInMemory || s?.getItem(STARTED_KEY)) return null;
  } catch {
    // ignore
  }
  startedInMemory = true;
  try {
    s?.setItem(STARTED_KEY, '1');
  } catch {
    // ignore
  }
  return trackBookingEvent('booking_started', params);
}

/** After a completed booking the next visit to /booking is a new attempt. */
export function resetBookingStarted() {
  startedInMemory = false;
  try {
    session()?.removeItem(STARTED_KEY);
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// Once-per-key events (payment_cancelled / payment_failed on reload).
// ---------------------------------------------------------------------------

export function trackBookingEventOnce(key: string, name: BookingEventName, params: BookingEventParams = {}) {
  const s = session();
  const k = `zayro_once_${key}`.slice(0, 200);
  try {
    if (s?.getItem(k)) return null;
    s?.setItem(k, '1');
  } catch {
    // ignore
  }
  return trackBookingEvent(name, params);
}

/** Test helper. */
export function __resetBookingAnalytics() {
  startedInMemory = false;
  firstPartyStarted.clear();
}

