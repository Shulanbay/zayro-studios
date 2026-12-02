/**
 * Campaign attribution kept across page loads for the booking funnel
 * (UTM parameters and ad click IDs), so a visitor who lands from an ad,
 * browses and books later is still credited to that ad.
 *
 * Consent rules:
 *  - nothing is written to the browser before the visitor allows Analytics;
 *  - click IDs (gclid, fbclid, …) are stored and returned only with
 *    Advertising consent;
 *  - withdrawing Analytics consent deletes the stored record.
 *
 * Model: last non-direct touch within the attribution window — a visit with
 * UTM tags, a click ID or an external referrer replaces the stored touch; a
 * direct visit (typed URL, internal navigation) keeps it.
 */
import { CLICK_ID_KEYS, DEFAULT_ATTRIBUTION_WINDOW_DAYS, type CampaignParams, type CapturedTouch, type ClickIds } from '../attribution';
import type { ConsentState } from '../consent';

export const ATTRIBUTION_STORAGE_KEY = 'zayro_attribution_v1';

interface StoredTouch {
  utm: CampaignParams;
  clickIds: ClickIds;
  landingPath: string | null;
  referrerHost: string | null;
  at: number;
}

let memory: CapturedTouch | null = null;

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

const hasClickIds = (c: ClickIds | undefined) => !!c && Object.values(c).some(Boolean);
const hasUtm = (u: CampaignParams | undefined) => !!u && Object.values(u).some(Boolean);

/** True when the touch says where the visitor came from (not a direct / internal visit). */
export function isNonDirect(t: Pick<CapturedTouch, 'utm' | 'clickIds' | 'referrerHost'> | null | undefined): boolean {
  return !!t && (hasUtm(t.utm) || hasClickIds(t.clickIds) || !!t.referrerHost);
}

function read(): StoredTouch | null {
  const s = storage();
  if (!s) return null;
  try {
    const raw = s.getItem(ATTRIBUTION_STORAGE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as StoredTouch;
    if (!v || typeof v.at !== 'number' || Date.now() - v.at > DEFAULT_ATTRIBUTION_WINDOW_DAYS * 86_400_000) {
      s.removeItem(ATTRIBUTION_STORAGE_KEY);
      return null;
    }
    return v;
  } catch {
    return null;
  }
}

/**
 * Called by the tracker when the page's touch is captured and whenever
 * consent changes. Keeps the touch in memory for this page; persists it
 * only as far as consent allows.
 */
export function rememberTouch(touch: CapturedTouch | null, consent: ConsentState | null) {
  if (touch) memory = touch;
  const s = storage();
  if (!s) return;
  try {
    if (!consent?.analytics) {
      if (consent) s.removeItem(ATTRIBUTION_STORAGE_KEY);
      return;
    }
    const stored = read();
    const current = memory;
    let next: StoredTouch | null = stored;
    if (current && (isNonDirect(current) || !stored)) {
      next = { utm: current.utm ?? {}, clickIds: current.clickIds ?? {}, landingPath: current.landingPath, referrerHost: current.referrerHost, at: Date.now() };
    }
    if (!next) return;
    if (!consent.advertising) next = { ...next, clickIds: {} };
    s.setItem(ATTRIBUTION_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // storage full / blocked: attribution falls back to this page only
  }
}

export interface FunnelAttribution {
  source?: string;
  medium?: string;
  campaign?: string;
  content?: string;
  term?: string;
  landing_page?: string;
  gclid?: string;
  gbraid?: string;
  wbraid?: string;
  fbclid?: string;
  ttclid?: string;
  rdt_cid?: string;
  epik?: string;
  twclid?: string;
}

/** The attribution to attach to funnel events, as far as consent allows (empty without Analytics consent). */
export function currentAttribution(consent: ConsentState | null): FunnelAttribution {
  if (!consent?.analytics) return {};
  const stored = read();
  const t = memory && isNonDirect(memory) ? memory : stored ?? memory;
  if (!t) return {};
  const out: FunnelAttribution = {};
  const u = t.utm ?? {};
  if (u.utm_source) out.source = u.utm_source;
  if (u.utm_medium) out.medium = u.utm_medium;
  if (u.utm_campaign) out.campaign = u.utm_campaign;
  if (u.utm_content) out.content = u.utm_content;
  if (u.utm_term) out.term = u.utm_term;
  if (!out.source && t.referrerHost) {
    out.source = t.referrerHost;
    out.medium = 'referral';
  }
  if (t.landingPath) out.landing_page = t.landingPath;
  if (consent.advertising) for (const k of CLICK_ID_KEYS) if (t.clickIds?.[k]) out[k] = t.clickIds[k] as string;
  return out;
}

/** Test helper. */
export function __resetAttributionStore() {
  memory = null;
}
