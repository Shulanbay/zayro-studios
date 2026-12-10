import { NextRequest, NextResponse } from 'next/server';
import { actorOf, requirePermission } from '@/lib/crm/auth';
import { writeAudit } from '@/lib/crm/audit';
import { csvFilename, toCsv, type CsvColumn } from '@/lib/crm/csv';
import { errorResponse } from '@/lib/crm/errors';
import { parseRange } from '@/lib/crm/range';
import { addDays } from '@/lib/crm/time';
import { exportRows, parseModel, type ExportRow } from '@/lib/analytics/server/metrics';
import { parseFilters } from '@/lib/analytics/server/kpis';
import { PAGE_SORTS, pageReport, type PageRow, type PageSort } from '@/lib/analytics/server/reports';
import { getAdminI18n } from '@/lib/i18n/server';
import type { AdminI18n } from '@/lib/i18n';

export const dynamic = 'force-dynamic';

const money = (cents: number) => (cents / 100).toFixed(2);
const rate = (a: number, b: number) => (b > 0 ? (a / b).toFixed(4) : '');

/**
 * Aggregate marketing CSV: one row per day × source × medium × campaign.
 * Only these columns exist — no names, emails, phones, companies, notes,
 * booking references, Stripe / Calendar IDs, tokens, click IDs, IPs or
 * User-Agents. Formula-injection safe (shared CSV writer). Audited.
 */
/** Column headers follow the admin's language; values stay machine-readable (ISO dates, dot decimals, USD). */
function columns({ t }: AdminI18n): CsvColumn<ExportRow>[] {
  const h = (key: 'date' | 'source' | 'medium' | 'campaign' | 'sessions' | 'visitors' | 'pageViews' | 'bookingStarts' | 'checkouts' | 'purchases' | 'gross' | 'refunds' | 'net' | 'startRate' | 'purchaseRate') =>
    t(`analytics.export.${key}`);
  return [
    { header: h('date'), value: (r) => r.date },
    { header: h('source'), value: (r) => r.source },
    { header: h('medium'), value: (r) => r.medium },
    { header: h('campaign'), value: (r) => r.campaign },
    { header: h('sessions'), value: (r) => r.sessions },
    { header: h('visitors'), value: (r) => r.visitors },
    { header: h('pageViews'), value: (r) => r.pageViews },
    { header: h('bookingStarts'), value: (r) => r.bookingStarts },
    { header: h('checkouts'), value: (r) => r.checkouts },
    { header: h('purchases'), value: (r) => r.purchases },
    { header: h('gross'), value: (r) => money(r.gross) },
    { header: h('refunds'), value: (r) => money(r.refunds) },
    { header: h('net'), value: (r) => money(r.net) },
    { header: h('startRate'), value: (r) => rate(r.bookingStarts, r.sessions) },
    { header: h('purchaseRate'), value: (r) => rate(r.purchases, r.sessions) },
  ];
}

/** Pages report CSV: aggregates per page path, same columns as the Pages tab. */
function pageColumns({ t }: AdminI18n): CsvColumn<PageRow>[] {
  const ratio = (v: number | null) => (v === null ? '' : v.toFixed(4));
  return [
    { header: t('reports.pages.cols.page'), value: (r) => r.path },
    { header: t('reports.pages.cols.title'), value: (r) => r.title ?? '' },
    { header: t('reports.pages.cols.views'), value: (r) => r.views },
    { header: t('reports.pages.cols.visitors'), value: (r) => r.visitors },
    { header: t('reports.pages.cols.entrances'), value: (r) => r.entrances },
    { header: t('reports.pages.cols.exits'), value: (r) => r.exits },
    { header: t('reports.pages.cols.avgSeconds'), value: (r) => (r.avgSeconds === null ? '' : Math.round(r.avgSeconds)) },
    { header: t('reports.pages.cols.bounceRate'), value: (r) => ratio(r.bounceRate) },
    { header: t('reports.pages.cols.exitRate'), value: (r) => ratio(r.exitRate) },
    { header: t('reports.pages.cols.ctaClicks'), value: (r) => r.ctaClicks },
    { header: t('reports.pages.cols.bookingStarts'), value: (r) => r.bookingStarts },
    { header: t('reports.pages.cols.checkouts'), value: (r) => r.checkouts },
    { header: t('reports.pages.cols.purchases'), value: (r) => r.purchases },
    { header: t('reports.pages.cols.leads'), value: (r) => r.leads },
    { header: t('reports.pages.cols.conversionRate'), value: (r) => ratio(r.conversionRate) },
    { header: t('reports.pages.cols.revenue'), value: (r) => money(r.revenue) },
  ];
}

export async function GET(request: NextRequest) {
  const guard = await requirePermission(request, 'analytics.export');
  if (!guard.ok) return guard.response;
  try {
    const sp = Object.fromEntries(request.nextUrl.searchParams.entries());
    let range = parseRange(sp, 30);
    if (range.from < addDays(range.to, -400)) range = { from: addDays(range.to, -400), to: range.to };
    const model = parseModel(sp.model);
    if (sp.kind === 'pages') {
      const filters = parseFilters(sp);
      const sort: PageSort = (PAGE_SORTS as readonly string[]).includes(sp.sort ?? '') ? (sp.sort as PageSort) : 'views';
      const { rows: pageRows } = await pageReport(range, filters, { q: (sp.q ?? '').trim().slice(0, 100) || undefined, sort, dir: sp.dir === 'asc' ? 'asc' : 'desc', limit: 5000 });
      const csv = toCsv(pageColumns(getAdminI18n(guard.admin)), pageRows);
      await writeAudit({ actor: actorOf(guard.admin), operation: 'analytics.export', entityType: 'analytics', metadata: { kind: 'pages', from: range.from, to: range.to, rows: pageRows.length } });
      return new NextResponse(csv, {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${csvFilename(`pages-${range.from}-to-${range.to}`)}"`,
          'Cache-Control': 'no-store',
        },
      });
    }
    const rows = await exportRows(range, model);
    const csv = toCsv(columns(getAdminI18n(guard.admin)), rows);
    await writeAudit({ actor: actorOf(guard.admin), operation: 'analytics.export', entityType: 'analytics', metadata: { from: range.from, to: range.to, model, rows: rows.length } });
    return new NextResponse(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${csvFilename(`marketing-${range.from}-to-${range.to}`)}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    return errorResponse(error, 'analytics export');
  }
}
