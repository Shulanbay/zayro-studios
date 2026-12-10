/**
 * Booking options shared by the public flow, the API routes and the CRM:
 * session length in hours, add-on selection and the intake questions that
 * help the studio prepare. Pure — safe for client components and tests.
 * Prices are never decided here from client input; see lib/bookingQuote.ts.
 */
import { onlinePaymentFeeCents } from './onlinePaymentFee';

/** Longest session a customer can book online in one day. */
export const MAX_SESSION_HOURS = 9;

/** Categories sold by the hour: the customer picks how many hours. */
const HOURLY_CATEGORIES = ['podcast', 'video', 'livestream'];

type UnitService = { category: string; duration_minutes: number; metadata?: unknown };

function metaOf(service: { metadata?: unknown }): Record<string, unknown> {
  const m = service.metadata;
  return m && typeof m === 'object' && !Array.isArray(m) ? (m as Record<string, unknown>) : {};
}

/** How many units (hours) of this service one booking may contain. */
export function maxUnits(service: UnitService): number {
  if (!HOURLY_CATEGORIES.includes(service.category) || service.duration_minutes !== 60) return 1;
  return MAX_SESSION_HOURS;
}

/**
 * The fewest hours a customer may book (services.metadata.minHours, an
 * integer; 1 when unset or not an hourly service). Solo Session and
 * Podcast Pro had a 2-hour minimum in 0019; removed again in 0020 (1 hour).
 */
export function minUnits(service: UnitService): number {
  const max = maxUnits(service);
  if (max <= 1) return 1;
  const raw = metaOf(service).minHours;
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 ? Math.min(raw, max) : 1;
}

/** How the price is quoted: per booked hour, per episode (fixed length), or per session. */
export function pricingUnit(service: UnitService): 'hour' | 'episode' | 'session' {
  if (maxUnits(service) > 1) return 'hour';
  return metaOf(service).pricingUnit === 'episode' ? 'episode' : 'session';
}

/** True when the service includes a professionally edited episode (services.metadata.includesEditing). */
export function serviceIncludesEditing(service: { metadata?: unknown }): boolean {
  return metaOf(service).includesEditing === true;
}

/**
 * Validates the number of hours for a booking. Missing means the service's
 * minimum. `enforceMinimum: false` only for read-only availability lookups
 * and prepaid package sessions (one standard session per credit).
 */
export function normalizeUnits(value: unknown, service: UnitService, options: { enforceMinimum?: boolean } = {}): number | null {
  const min = options.enforceMinimum === false ? 1 : minUnits(service);
  const n =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+$/.test(value)
        ? parseInt(value, 10)
        : value === undefined || value === null
          ? minUnits(service)
          : NaN;
  if (!Number.isInteger(n) || n < min || n > maxUnits(service)) return null;
  return n;
}

// ---------------------------------------------------------------------------
// Camera limit
// ---------------------------------------------------------------------------

/** The studio runs at most this many cameras in one session. */
export const MAX_CAMERAS_PER_SESSION = 3;
export const ADDITIONAL_CAMERA_SLUG = 'additional-camera';

export type CameraConfig = { ok: true; included: number } | { ok: false; reason: string };

/**
 * The cameras a service includes, from `services.metadata.includedCameras`
 * (migration 0017). Strict: only a JSON integer from 1 to
 * MAX_CAMERAS_PER_SESSION is valid. Anything else is a configuration error,
 * and every caller then fails closed (no Additional Camera at all) — it
 * never guesses, so a mis-configured 3-camera package can't be sold extra
 * cameras and nothing is undercharged.
 */
export function cameraConfig(service: { metadata?: unknown }): CameraConfig {
  const meta = service.metadata;
  const raw = meta && typeof meta === 'object' && !Array.isArray(meta) ? (meta as { includedCameras?: unknown }).includedCameras : undefined;
  if (raw === undefined) return { ok: false, reason: 'includedCameras is missing' };
  if (typeof raw !== 'number' || !Number.isInteger(raw)) return { ok: false, reason: 'includedCameras is not an integer' };
  if (raw < 1) return { ok: false, reason: 'includedCameras is less than 1' };
  if (raw > MAX_CAMERAS_PER_SESSION) return { ok: false, reason: `includedCameras is more than the studio maximum of ${MAX_CAMERAS_PER_SESSION}` };
  return { ok: true, included: raw };
}

/** Cameras a service includes, or null when its configuration is invalid. */
export function includedCameras(service: { metadata?: unknown }): number | null {
  const c = cameraConfig(service);
  return c.ok ? c.included : null;
}

export type AddonAvailability = { limit: number; configError: string | null };

/**
 * The single rule for how many of `addon` a booking of `service` may have —
 * used by the public add-on list, the server quote (hold + Checkout),
 * Manage Booking extensions and their tests. Additional cameras keep a
 * session at or under MAX_CAMERAS_PER_SESSION: Solo Session (1
 * included) may add 2; Podcast Pro and Full Production (3 included)
 * none. An invalid camera configuration allows none.
 */
export function addonAvailability(service: { metadata?: unknown }, addon: { slug: string; max_quantity: number }): AddonAvailability {
  if (addon.slug !== ADDITIONAL_CAMERA_SLUG) return { limit: addon.max_quantity, configError: null };
  const config = cameraConfig(service);
  if (!config.ok) return { limit: 0, configError: config.reason };
  return { limit: Math.max(0, Math.min(addon.max_quantity, MAX_CAMERAS_PER_SESSION - config.included)), configError: null };
}

/** How many of `addon` are allowed (0 = not offered). See addonAvailability. */
export function addonLimit(service: { metadata?: unknown }, addon: { slug: string; max_quantity: number }): number {
  return addonAvailability(service, addon).limit;
}

export interface AddonChoice {
  id: number;
  quantity: number;
}

export interface BookingSelection {
  units: number;
  addons: AddonChoice[];
  /** The studio setup the customer chose (podcast). */
  setupId?: number;
}

/** Cleans a client-sent add-on list: integer ids, quantity ≥ 1, no duplicates. */
export function normalizeAddonChoices(value: unknown): AddonChoice[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 30) return null;
  const byId = new Map<number, number>();
  for (const item of value) {
    const id = Number((item as { id?: unknown })?.id);
    const quantity = Number((item as { quantity?: unknown })?.quantity);
    if (!Number.isInteger(id) || id < 1 || !Number.isInteger(quantity) || quantity < 0 || quantity > 20) return null;
    if (quantity > 0) byId.set(id, quantity);
  }
  return Array.from(byId, ([id, quantity]) => ({ id, quantity })).sort((a, b) => a.id - b.id);
}

// ---------------------------------------------------------------------------
// Intake questions
// ---------------------------------------------------------------------------

export const RECORDING_TYPES = ['Podcast', 'Interview', 'YouTube Video', 'Online Course', 'Social Media Content', 'Other'] as const;
export const EDITING_CHOICES = ['yes', 'no', 'maybe'] as const;
export const EDITING_LABELS: Record<(typeof EDITING_CHOICES)[number], string> = { yes: 'Yes', no: 'No', maybe: 'Maybe' };
export const MAX_PEOPLE = 6;
export const MAX_GUESTS = 8;

export interface Intake {
  peopleRecording?: number;
  peopleOnCamera?: number;
  recordingType?: string;
  editing?: (typeof EDITING_CHOICES)[number];
  project?: string;
  guests?: string[];
  /** Guest names, in the same order as `guests` ('' when not given). */
  guestNames?: string[];
  /** Name of the chosen studio setup at booking time (set by the server). */
  setupName?: string;
}

export type IntakeField = 'peopleRecording' | 'peopleOnCamera' | 'recordingType' | 'editing' | 'project' | 'guests';

/** Which questions a service category asks, and which must be answered. */
export function intakeFields(category: string): { ask: IntakeField[]; required: IntakeField[] } {
  if (HOURLY_CATEGORIES.includes(category)) {
    return {
      ask: ['peopleRecording', 'recordingType', 'editing', 'project', 'guests'],
      required: ['peopleRecording', 'recordingType', 'editing'],
    };
  }
  if (category === 'photography') return { ask: ['peopleRecording', 'project', 'guests'], required: ['peopleRecording'] };
  if (category === 'tour') return { ask: ['peopleRecording'], required: [] };
  return { ask: ['peopleRecording', 'project'], required: [] };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type IntakeResult = { ok: true; intake: Intake } | { ok: false; error: string };

/** Validates the answers for a category; unknown keys are dropped. */
export function parseIntake(raw: unknown, category: string, customerEmail?: string): IntakeResult {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const { ask, required } = intakeFields(category);
  const intake: Intake = {};
  const missing = (field: IntakeField) => required.includes(field);

  const count = (field: 'peopleRecording' | 'peopleOnCamera', label: string): string | null => {
    if (!ask.includes(field)) return null;
    const v = input[field];
    if (v === undefined || v === null || v === '') return missing(field) ? `Please tell us ${label}.` : null;
    const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? parseInt(v, 10) : NaN;
    if (!Number.isInteger(n) || n < (field === 'peopleOnCamera' ? 0 : 1) || n > MAX_PEOPLE) {
      return `${label[0].toUpperCase()}${label.slice(1)} must be a number up to ${MAX_PEOPLE}.`;
    }
    intake[field] = n;
    return null;
  };

  const peopleLabel = category === 'photography' ? 'how many people are in the shoot' : category === 'tour' ? 'how many people are visiting' : 'how many people will be recording';
  const e1 = count('peopleRecording', peopleLabel);
  if (e1) return { ok: false, error: e1 };

  if (ask.includes('recordingType')) {
    const v = typeof input.recordingType === 'string' ? input.recordingType.trim() : '';
    if (!v) {
      if (missing('recordingType')) return { ok: false, error: 'Please tell us what you are recording.' };
    } else if (!(RECORDING_TYPES as readonly string[]).includes(v)) {
      return { ok: false, error: 'Please choose what you are recording from the list.' };
    } else intake.recordingType = v;
  }

  if (ask.includes('editing')) {
    const v = typeof input.editing === 'string' ? input.editing.trim().toLowerCase() : '';
    if (!v) {
      if (missing('editing')) return { ok: false, error: 'Please tell us whether you need editing.' };
    } else if (!(EDITING_CHOICES as readonly string[]).includes(v)) {
      return { ok: false, error: 'Please answer the editing question with Yes, No or Maybe.' };
    } else intake.editing = v as Intake['editing'];
  }

  if (ask.includes('project') && input.project !== undefined && input.project !== null) {
    if (typeof input.project !== 'string' || input.project.length > 2000) return { ok: false, error: 'The project description is too long.' };
    const v = input.project.trim();
    if (v) intake.project = v;
  }

  if (ask.includes('guests') && input.guests !== undefined && input.guests !== null) {
    if (!Array.isArray(input.guests) || input.guests.length > MAX_GUESTS) return { ok: false, error: `You can add up to ${MAX_GUESTS} guests.` };
    // Each guest is an email, or { email, name }.
    const seen = new Map<string, string>();
    const own = customerEmail?.trim().toLowerCase();
    for (const g of input.guests) {
      const rawEmail = typeof g === 'string' ? g : (g as { email?: unknown } | null)?.email;
      const rawName = typeof g === 'string' ? '' : (g as { name?: unknown } | null)?.name;
      if (typeof rawEmail !== 'string' || (rawName !== undefined && rawName !== null && typeof rawName !== 'string')) {
        return { ok: false, error: 'Guest emails must be email addresses.' };
      }
      let email = rawEmail.trim().toLowerCase();
      let name = typeof rawName === 'string' ? rawName.trim().slice(0, 100) : '';
      // An email typed into the name field (and no email given): use it as the email.
      if (!email && EMAIL_RE.test(name)) {
        email = name.toLowerCase();
        name = '';
      }
      if (!email) {
        if (name) return { ok: false, error: `Please add an email for guest "${name.slice(0, 60)}".` };
        continue;
      }
      if (email.length > 255 || !EMAIL_RE.test(email)) return { ok: false, error: `"${rawEmail.trim().slice(0, 60)}" is not a valid guest email.` };
      if (email !== own && !seen.has(email)) seen.set(email, name);
    }
    if (seen.size) {
      intake.guests = Array.from(seen.keys());
      if (Array.from(seen.values()).some(Boolean)) intake.guestNames = Array.from(seen.values());
    }
  }

  return { ok: true, intake };
}

/** Human-readable lines for staff (owner email, calendar event, CRM). Never includes guest emails. */
export function intakeSummary(intake: unknown): [string, string][] {
  const i = (intake && typeof intake === 'object' ? intake : {}) as Intake;
  const rows: [string, string][] = [];
  if (i.setupName) rows.push(['Setup', i.setupName]);
  if (i.recordingType) rows.push(['Recording', i.recordingType]);
  if (typeof i.peopleRecording === 'number') rows.push(['People', String(i.peopleRecording)]);
  if (typeof i.peopleOnCamera === 'number') rows.push(['On camera', String(i.peopleOnCamera)]);
  if (i.editing) rows.push(['Editing needed', EDITING_LABELS[i.editing] ?? i.editing]);
  if (Array.isArray(i.guests) && i.guests.length) rows.push(['Guests invited', String(i.guests.length)]);
  if (i.project) rows.push(['Project', i.project]);
  return rows;
}

// ---------------------------------------------------------------------------
// Quote maths (integer cents)
// ---------------------------------------------------------------------------

export interface QuoteLine {
  kind: 'service' | 'addon';
  referenceId: number;
  name: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
  /** For add-ons: 'session' or 'hour'. */
  unit?: 'session' | 'hour';
}

export interface Quote {
  lines: QuoteLine[];
  units: number;
  durationMinutes: number;
  subtotal: number;
  taxAmount: number;
  processingFee: number;
  total: number;
  taxRate: number;
  currency: 'USD';
}

export interface AddonPrice {
  id: number;
  name: string;
  price_cents: number;
  unit: 'session' | 'hour';
}

/**
 * Service × hours plus add-ons. Per-hour add-ons are charged for every
 * booked hour (rounded up), per-session add-ons once per quantity.
 */
export function computeQuote(args: {
  service: { id: number; name: string; base_price: string; duration_minutes: number };
  units: number;
  addons: { addon: AddonPrice; quantity: number }[];
  /** Kept for compatibility with old callers; online checkout never adds sales tax. */
  taxRate?: number;
}): Quote {
  const base = Math.round(parseFloat(args.service.base_price) * 100);
  const durationMinutes = args.service.duration_minutes * args.units;
  const hours = Math.max(1, Math.ceil(durationMinutes / 60));
  const lines: QuoteLine[] = [
    { kind: 'service', referenceId: args.service.id, name: args.service.name, quantity: args.units, unitPriceCents: base, totalCents: base * args.units },
  ];
  for (const { addon, quantity } of args.addons) {
    const multiplier = addon.unit === 'hour' ? quantity * hours : quantity;
    lines.push({
      kind: 'addon',
      referenceId: addon.id,
      name: addon.name,
      quantity: multiplier,
      unitPriceCents: addon.price_cents,
      totalCents: addon.price_cents * multiplier,
      unit: addon.unit,
    });
  }
  const subtotal = lines.reduce((sum, l) => sum + l.totalCents, 0);
  const processingFee = onlinePaymentFeeCents(subtotal);
  return { lines, units: args.units, durationMinutes, subtotal, taxAmount: 0, processingFee, total: subtotal + processingFee, taxRate: 0, currency: 'USD' };
}

/** Guests as { email, name } pairs (name may be empty). */
export function guestList(intake: unknown): { email: string; name: string }[] {
  const i = (intake && typeof intake === 'object' ? intake : {}) as Intake;
  if (!Array.isArray(i.guests)) return [];
  return i.guests.filter((e) => typeof e === 'string').map((email, idx) => ({ email, name: (Array.isArray(i.guestNames) && typeof i.guestNames[idx] === 'string' ? i.guestNames[idx] : '') || '' }));
}
