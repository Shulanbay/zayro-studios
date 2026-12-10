import { sql, type SQL } from 'drizzle-orm';
import { db } from '@/lib/db';
import { rowsOf } from '@/lib/db/types';
import type { DateRange } from '@/lib/crm/metrics';
import { addDays, daysBetween, wallTimeToUtc } from '@/lib/crm/time';
import type { EventName } from '../catalog';
import { asObject, hasFilters, sessionFilter, type KpiFilters } from './kpis';

/**
 * Squarespace-style reports for /admin/analytics tabs: pages, engagement,
 * audience (geography / technology) and the anonymous session feed.
 *
 * Aggregates only, from the first-party tables. Sessions exist only for
 * visitors with Analytics consent, so session-based numbers (entrances,
 * exits, bounce, time) cover consented visits; page views also include
 * cookieless views. Nothing here returns a customer, booking reference,
 * IP, User-Agent, click ID or Stripe value.
 */

const COLLECTED = sql`('paid', 'partially_refunded', 'refunded')`;
const ET = sql.raw(`'America/New_York'`);
/** A page "view" longer than this is treated as an idle tab and capped. */
const MAX_VIEW_SECONDS = 1800;
const n = (v: unknown) => Number(v ?? 0) || 0;
const ratio = (a: number, b: number) => (b > 0 ? a / b : null);

function bounds(range: DateRange) {
  return { start: wallTimeToUtc(range.from, '00:00'), end: wallTimeToUtc(addDays(range.to, 1), '00:00') };
}

/** Sessions in range that match the filters (alias s). */
function sessionsIn(range: DateRange, f: KpiFilters): SQL {
  const { start, end } = bounds(range);
  return sql`s.started_at >= ${start} AND s.started_at < ${end} AND ${sessionFilter(f)}`;
}

/**
 * Funnel scope for filtered funnels. Events count when they belong to a
 * matching session, or — for server events without a session — to a booking
 * whose attributed (conversion) session matches.
 */
export function funnelScope(f: KpiFilters): { sessions: SQL; events: SQL } | undefined {
  if (!hasFilters(f)) return undefined;
  const filter = sessionFilter(f);
  return {
    sessions: filter,
    events: sql`(session_id IN (SELECT s.id FROM analytics_sessions s WHERE ${filter})
                 OR booking_id IN (SELECT fa.booking_id FROM analytics_attributions fa JOIN analytics_sessions s ON s.id = fa.session_id WHERE ${filter}))`,
  };
}

export interface EngagementSummary {
  sessions: number;
  engagedSessions: number;
  bounceRate: number | null;
  avgSessionSeconds: number | null;
  pagesPerSession: number | null;
}

/**
 * Bounce rate = sessions that were not engaged ÷ sessions (GA4 definition;
 * engaged = 10 s on the site, 2+ page views or a conversion). Session
 * duration = last activity − start (a single-page visit with no further
 * activity counts as 0 s), capped at 4 h.
 */
export async function engagementSummary(range: DateRange, f: KpiFilters = {}): Promise<EngagementSummary> {
  const [r] = rowsOf<Record<string, number | null>>(
    await db.execute(sql`
      SELECT count(*)::int AS sessions, count(*) FILTER (WHERE s.engaged)::int AS engaged,
             avg(LEAST(extract(epoch FROM s.last_seen_at - s.started_at), 14400))::float8 AS avg_seconds,
             avg(s.page_view_count) FILTER (WHERE s.page_view_count > 0)::float8 AS pages
        FROM analytics_sessions s WHERE ${sessionsIn(range, f)}`)
  );
  const sessions = n(r?.sessions);
  const engaged = n(r?.engaged);
  return {
    sessions,
    engagedSessions: engaged,
    bounceRate: ratio(sessions - engaged, sessions),
    avgSessionSeconds: sessions > 0 && r?.avg_seconds !== null ? n(r?.avg_seconds) : null,
    pagesPerSession: r?.pages === null || r?.pages === undefined ? null : n(r.pages),
  };
}

export const PAGE_SORTS = ['views', 'visitors', 'entrances', 'exits', 'avgSeconds', 'bounceRate', 'exitRate', 'ctaClicks', 'bookingStarts', 'purchases', 'leads', 'revenue'] as const;
export type PageSort = (typeof PAGE_SORTS)[number];
const SORT_SQL: Record<PageSort, string> = {
  views: 'views',
  visitors: 'visitors',
  entrances: 'entrances',
  exits: 'exits',
  avgSeconds: 'avg_seconds',
  bounceRate: 'bounce_rate',
  exitRate: 'exit_rate',
  ctaClicks: 'cta',
  bookingStarts: 'starts',
  purchases: 'purchases',
  leads: 'leads',
  revenue: 'revenue',
};
export const PAGE_SIZE = 50;

export interface PageRow {
  path: string;
  title: string | null;
  views: number;
  visitors: number;
  entrances: number;
  exits: number;
  avgSeconds: number | null;
  bounceRate: number | null;
  exitRate: number | null;
  ctaClicks: number;
  bookingStarts: number;
  checkouts: number;
  purchases: number;
  leads: number;
  conversionRate: number | null;
  revenue: number;
}

/**
 * One row per normalized page path (query strings are never stored).
 *  - views / visitors: page_view events (views include cookieless ones);
 *  - entrances / bounce rate / conversion rate: sessions that landed here;
 *  - exits / exit rate: sessions whose last page was this one ÷ consented views;
 *  - avg time: until the next page view of the session, or the session's last
 *    activity for its last page, capped at 30 min (an estimate);
 *  - CTA clicks and booking starts happen on the page itself;
 *  - checkouts, purchases, leads and booking revenue are credited to the
 *    landing page of the session that converted.
 */
export async function pageReport(
  range: DateRange,
  f: KpiFilters = {},
  opts: { q?: string; sort?: PageSort; dir?: 'asc' | 'desc'; page?: number; path?: string; limit?: number } = {}
): Promise<{ rows: PageRow[]; total: number }> {
  const { start, end } = bounds(range);
  const inRange = sql`e.occurred_at >= ${start} AND e.occurred_at < ${end}`;
  const filtered = hasFilters(f);
  const eventScope = filtered ? sql`e.session_id IN (SELECT s.id FROM analytics_sessions s WHERE ${sessionsIn(range, f)})` : sql`true`;
  const where: SQL[] = [sql`true`];
  if (opts.path) where.push(sql`p.path = ${opts.path}`);
  if (opts.q) where.push(sql`(p.path ILIKE ${`%${opts.q}%`} OR v.title ILIKE ${`%${opts.q}%`})`);
  const sort = sql.raw(`${SORT_SQL[opts.sort ?? 'views']} ${opts.dir === 'asc' ? 'ASC' : 'DESC'} NULLS LAST, path ASC`);
  const limit = opts.limit ?? PAGE_SIZE;
  const offset = Math.max(0, (opts.page ?? 1) - 1) * limit;
  const rows = rowsOf<Record<string, any>>(
    await db.execute(sql`
      WITH pv AS (
        SELECT e.session_id, e.visitor_id, e.page_path, e.occurred_at, ${asObject('e.properties')}->>'title' AS title,
               CASE WHEN e.session_id IS NULL THEN NULL ELSE lead(e.occurred_at) OVER (PARTITION BY e.session_id ORDER BY e.occurred_at) END AS next_at
          FROM analytics_events e
         WHERE e.event_name = 'page_view' AND e.page_path IS NOT NULL AND ${inRange} AND ${eventScope}
      ),
      v AS (
        SELECT pv.page_path AS path, count(*)::int AS views, count(DISTINCT pv.visitor_id)::int AS visitors,
               count(*) FILTER (WHERE pv.session_id IS NOT NULL)::int AS consented_views,
               avg(GREATEST(0, LEAST(extract(epoch FROM coalesce(pv.next_at, s.last_seen_at) - pv.occurred_at), ${MAX_VIEW_SECONDS}))) FILTER (WHERE pv.session_id IS NOT NULL)::float8 AS avg_seconds,
               (array_agg(pv.title ORDER BY pv.occurred_at DESC) FILTER (WHERE pv.title IS NOT NULL AND pv.title <> ''))[1] AS title
          FROM pv LEFT JOIN analytics_sessions s ON s.id = pv.session_id
         GROUP BY 1
      ),
      ent AS (
        SELECT s.landing_path AS path, count(*)::int AS entrances, count(*) FILTER (WHERE NOT s.engaged)::int AS bounces, count(*) FILTER (WHERE s.converted)::int AS converted
          FROM analytics_sessions s WHERE ${sessionsIn(range, f)} AND s.landing_path IS NOT NULL GROUP BY 1
      ),
      ex AS (
        SELECT s.exit_path AS path, count(*)::int AS exits FROM analytics_sessions s WHERE ${sessionsIn(range, f)} AND s.exit_path IS NOT NULL GROUP BY 1
      ),
      act AS (
        SELECT e.page_path AS path,
               count(*) FILTER (WHERE e.event_name IN ('click_cta', 'click_book_now'))::int AS cta,
               count(DISTINCT coalesce(e.session_id::text, e.id::text)) FILTER (WHERE e.event_name = 'booking_started')::int AS starts
          FROM analytics_events e
         WHERE e.event_name IN ('click_cta', 'click_book_now', 'booking_started') AND e.page_path IS NOT NULL AND ${inRange} AND ${eventScope}
         GROUP BY 1
      ),
      conv AS (
        SELECT s.landing_path AS path,
               count(*) FILTER (WHERE e.event_name = 'checkout_created')::int AS checkouts,
               count(*) FILTER (WHERE e.event_name = 'purchase_confirmed')::int AS purchases,
               count(*) FILTER (WHERE e.event_name = 'contact_submitted')::int AS leads
          FROM analytics_events e JOIN analytics_sessions s ON s.id = e.session_id
         WHERE e.event_name IN ('checkout_created', 'purchase_confirmed', 'contact_submitted') AND ${inRange} AND ${sessionFilter(f)}
         GROUP BY 1
      ),
      rev AS (
        SELECT s.landing_path AS path, coalesce(sum(p.total_cents), 0)::int AS cents
          FROM purchases p
          JOIN bookings b ON b.purchase_id = p.id
          JOIN analytics_attributions a ON a.booking_id = b.id
          JOIN analytics_sessions s ON s.id = a.session_id
         WHERE p.status IN ${COLLECTED} AND p.purchased_at >= ${start} AND p.purchased_at < ${end} AND ${sessionFilter(f)}
         GROUP BY 1
      ),
      p AS (SELECT path FROM v UNION SELECT path FROM ent UNION SELECT path FROM ex)
      SELECT p.path, v.title, coalesce(v.views, 0) AS views, coalesce(v.visitors, 0) AS visitors, coalesce(ent.entrances, 0) AS entrances,
             coalesce(ex.exits, 0) AS exits, v.avg_seconds, coalesce(act.cta, 0) AS cta, coalesce(act.starts, 0) AS starts,
             coalesce(conv.checkouts, 0) AS checkouts, coalesce(conv.purchases, 0) AS purchases, coalesce(conv.leads, 0) AS leads,
             coalesce(rev.cents, 0) AS revenue, coalesce(ent.converted, 0) AS converted,
             CASE WHEN coalesce(ent.entrances, 0) > 0 THEN ent.bounces::float8 / ent.entrances END AS bounce_rate,
             CASE WHEN coalesce(v.consented_views, 0) > 0 THEN LEAST(1, coalesce(ex.exits, 0)::float8 / v.consented_views) END AS exit_rate,
             count(*) OVER ()::int AS total
        FROM p
        LEFT JOIN v ON v.path = p.path LEFT JOIN ent ON ent.path = p.path LEFT JOIN ex ON ex.path = p.path
        LEFT JOIN act ON act.path = p.path LEFT JOIN conv ON conv.path = p.path LEFT JOIN rev ON rev.path = p.path
       WHERE ${sql.join(where, sql` AND `)}
       ORDER BY ${sort}
       LIMIT ${limit} OFFSET ${offset}`)
  );
  return {
    total: n(rows[0]?.total),
    rows: rows.map((r) => ({
      path: String(r.path),
      title: r.title ? String(r.title) : null,
      views: n(r.views),
      visitors: n(r.visitors),
      entrances: n(r.entrances),
      exits: n(r.exits),
      avgSeconds: r.avg_seconds === null ? null : n(r.avg_seconds),
      bounceRate: r.bounce_rate === null ? null : n(r.bounce_rate),
      exitRate: r.exit_rate === null ? null : n(r.exit_rate),
      ctaClicks: n(r.cta),
      bookingStarts: n(r.starts),
      checkouts: n(r.checkouts),
      purchases: n(r.purchases),
      leads: n(r.leads),
      conversionRate: ratio(n(r.converted), n(r.entrances)),
      revenue: n(r.revenue),
    })),
  };
}

/** Daily views and the top traffic sources of sessions that entered on one page. */
export async function pageDetail(range: DateRange, path: string, f: KpiFilters = {}) {
  const { start, end } = bounds(range);
  const days = Math.min(daysBetween(range.from, range.to) + 1, 400);
  const daily = rowsOf<{ d: string; views: number }>(
    await db.execute(sql`
      SELECT to_char(e.occurred_at AT TIME ZONE ${ET}, 'YYYY-MM-DD') AS d, count(*)::int AS views
        FROM analytics_events e
       WHERE e.event_name = 'page_view' AND e.page_path = ${path} AND e.occurred_at >= ${start} AND e.occurred_at < ${end}
         AND ${hasFilters(f) ? sql`e.session_id IN (SELECT s.id FROM analytics_sessions s WHERE ${sessionsIn(range, f)})` : sql`true`}
       GROUP BY 1`)
  );
  const sources = rowsOf<{ platform: string | null; source: string | null; medium: string | null; entrances: number; converted: number }>(
    await db.execute(sql`
      SELECT s.platform, s.session_source AS source, s.session_medium AS medium, count(*)::int AS entrances, count(*) FILTER (WHERE s.converted)::int AS converted
        FROM analytics_sessions s WHERE ${sessionsIn(range, f)} AND s.landing_path = ${path}
       GROUP BY 1, 2, 3 ORDER BY 4 DESC LIMIT 15`)
  );
  const byDay = new Map(daily.map((r) => [r.d, n(r.views)]));
  return {
    series: Array.from({ length: days }, (_, i) => {
      const date = addDays(range.from, i);
      return { date, views: byDay.get(date) ?? 0 };
    }),
    sources: sources.map((r) => ({ platform: r.platform ?? 'direct', source: r.source ?? '(direct)', medium: r.medium ?? '(none)', entrances: n(r.entrances), converted: n(r.converted) })),
  };
}

/** Browser events shown on the Engagement tab (page views and money events have their own reports). */
const ENGAGEMENT_EVENTS: EventName[] = [
  'engaged',
  'scroll_depth',
  'view_section',
  'click_cta',
  'click_book_now',
  'phone_clicked',
  'email_clicked',
  'directions_clicked',
  'click_instagram',
  'click_whatsapp',
  'view_package',
  'select_package',
  'view_gallery',
  'play_video',
  'pricing_viewed',
  'tour_cta_clicked',
  'contact_started',
  'booking_started',
]

export async function engagementEvents(range: DateRange, f: KpiFilters = {}) {
  const { start, end } = bounds(range);
  const scope = hasFilters(f) ? sql`e.session_id IN (SELECT s.id FROM analytics_sessions s WHERE ${sessionsIn(range, f)})` : sql`true`;
  const events = rowsOf<{ name: string; events: number; sessions: number }>(
    await db.execute(sql`
      SELECT e.event_name AS name, count(*)::int AS events, count(DISTINCT e.session_id)::int AS sessions
        FROM analytics_events e
       WHERE e.event_name IN (${sql.join(ENGAGEMENT_EVENTS.map((x) => sql`${x}`), sql`, `)}) AND e.occurred_at >= ${start} AND e.occurred_at < ${end} AND ${scope}
       GROUP BY 1 ORDER BY 2 DESC`)
  );
  const buttons = rowsOf<{ button: string; location: string | null; clicks: number }>(
    await db.execute(sql`
      SELECT ${asObject('e.properties')}->>'button_name' AS button, ${asObject('e.properties')}->>'button_location' AS location, count(*)::int AS clicks
        FROM analytics_events e
       WHERE e.event_name IN ('click_cta', 'click_book_now') AND e.occurred_at >= ${start} AND e.occurred_at < ${end} AND ${scope}
       GROUP BY 1, 2 HAVING ${asObject('e.properties')}->>'button_name' IS NOT NULL ORDER BY 3 DESC LIMIT 25`)
  );
  return {
    events: events.map((r) => ({ name: r.name, events: n(r.events), sessions: n(r.sessions) })),
    buttons: buttons.map((r) => ({ button: r.button, location: r.location, clicks: n(r.clicks) })),
  };
}

export const AUDIENCE_DIMENSIONS = ['country', 'region', 'device', 'browser', 'os'] as const;
export type AudienceDimension = (typeof AUDIENCE_DIMENSIONS)[number];
const DIMENSION_SQL: Record<AudienceDimension, string> = {
  country: 's.country',
  region: "CASE WHEN s.country IS NULL THEN NULL ELSE s.country || coalesce('-' || s.region, '') END",
  device: "coalesce(s.device_category, 'other')",
  browser: 's.browser',
  os: 's.os',
};

export interface AudienceRow {
  /** null = not recorded (older sessions, or the edge did not report it). */
  key: string | null;
  sessions: number;
  visitors: number;
  engagedRate: number | null;
  converted: number;
  conversionRate: number | null;
}

/** Sessions by country / region / device / browser / OS (coarse values only; no IP, city or coordinates are stored). */
export async function audience(range: DateRange, f: KpiFilters = {}): Promise<Record<AudienceDimension, AudienceRow[]>> {
  const out = {} as Record<AudienceDimension, AudienceRow[]>;
  await Promise.all(
    AUDIENCE_DIMENSIONS.map(async (dim) => {
      const rows = rowsOf<Record<string, any>>(
        await db.execute(sql`
          SELECT ${sql.raw(DIMENSION_SQL[dim])} AS k, count(*)::int AS sessions, count(DISTINCT s.visitor_id)::int AS visitors,
                 count(*) FILTER (WHERE s.engaged)::int AS engaged, count(*) FILTER (WHERE s.converted)::int AS converted
            FROM analytics_sessions s WHERE ${sessionsIn(range, f)}
           GROUP BY 1 ORDER BY 2 DESC LIMIT 25`)
      );
      out[dim] = rows.map((r) => ({
        key: r.k === null ? null : String(r.k),
        sessions: n(r.sessions),
        visitors: n(r.visitors),
        engagedRate: ratio(n(r.engaged), n(r.sessions)),
        converted: n(r.converted),
        conversionRate: ratio(n(r.converted), n(r.sessions)),
      }));
    })
  );
  return out;
}

/** Milestones shown in the session feed. */
const MILESTONES: EventName[] = ['booking_started', 'checkout_created', 'purchase_confirmed', 'tour_confirmed', 'contact_submitted', 'phone_clicked', 'email_clicked'];
export const ACTIVITY_PAGE_SIZE = 50;

export interface ActivityRow {
  /** Short one-way label for the session (not reversible to the visitor cookie or any person). */
  ref: string;
  startedAt: string;
  seconds: number;
  pageViews: number;
  pages: string[];
  milestones: string[];
  platform: string | null;
  source: string | null;
  medium: string | null;
  campaign: string | null;
  device: string | null;
  browser: string | null;
  os: string | null;
  country: string | null;
  region: string | null;
  returning: boolean;
  engaged: boolean;
  converted: boolean;
}

/**
 * Anonymous session feed (newest first). Deliberately has no customer,
 * booking, IP or User-Agent: sessions are never joined to people here.
 */
export async function activity(range: DateRange, f: KpiFilters = {}, page = 1): Promise<{ rows: ActivityRow[]; total: number }> {
  const offset = Math.max(0, page - 1) * ACTIVITY_PAGE_SIZE;
  const rows = rowsOf<Record<string, any>>(
    await db.execute(sql`
      SELECT substr(md5('zayro-session:' || s.id::text), 1, 8) AS ref, s.started_at,
             GREATEST(0, LEAST(extract(epoch FROM s.last_seen_at - s.started_at), 14400))::int AS seconds,
             s.page_view_count, s.platform, s.session_source, s.session_medium, s.session_campaign, s.device_category, s.browser, s.os,
             s.country, s.region, s.is_returning, s.engaged, s.converted,
             (SELECT array_agg(x.page_path ORDER BY x.occurred_at) FROM (
                SELECT e.page_path, e.occurred_at FROM analytics_events e WHERE e.session_id = s.id AND e.event_name = 'page_view' ORDER BY e.occurred_at LIMIT 12) x) AS pages,
             (SELECT array_agg(DISTINCT e.event_name) FROM analytics_events e
               WHERE e.session_id = s.id AND e.event_name IN (${sql.join(MILESTONES.map((x) => sql`${x}`), sql`, `)})) AS milestones,
             count(*) OVER ()::int AS total
        FROM analytics_sessions s WHERE ${sessionsIn(range, f)}
       ORDER BY s.started_at DESC
       LIMIT ${ACTIVITY_PAGE_SIZE} OFFSET ${offset}`)
  );
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : typeof v === 'string' ? v.replace(/^\{|\}$/g, '').split(',').filter(Boolean) : []);
  return {
    total: n(rows[0]?.total),
    rows: rows.map((r) => ({
      ref: String(r.ref),
      startedAt: new Date(r.started_at).toISOString(),
      seconds: n(r.seconds),
      pageViews: n(r.page_view_count),
      pages: list(r.pages),
      milestones: list(r.milestones),
      platform: r.platform ?? null,
      source: r.session_source ?? null,
      medium: r.session_medium ?? null,
      campaign: r.session_campaign ?? null,
      device: r.device_category ?? null,
      browser: r.browser ?? null,
      os: r.os ?? null,
      country: r.country ?? null,
      region: r.region ?? null,
      returning: !!r.is_returning,
      engaged: !!r.engaged,
      converted: !!r.converted,
    })),
  };
}
