import type { AdminI18n } from '@/lib/i18n';
import { Card } from '@/components/crm/ui';
import { AnalyticsRetryButton } from '@/components/crm/analytics';
import type { allDestinationStatuses } from '@/lib/analytics/server/config';
import type { deliveryHealth } from '@/lib/analytics/server/metrics';
import { PAGE_SORTS, type ActivityRow, type AudienceDimension, type AudienceRow, type PageRow, type PageSort } from '@/lib/analytics/server/reports';

/** Server-rendered building blocks for the /admin/analytics tabs (no chart library). */

type Href = (over: Record<string, string | undefined>) => string;

export function Info({ text }: { text: string }) {
  return (
    <span className="ml-1 text-zayro-gray cursor-help" title={text} aria-label={text}>
      ⓘ
    </span>
  );
}

export function Bars({ data, value, label, format }: { data: { key: string; label: string }[]; value: (i: number) => number; label: string; format: (v: number) => string }) {
  const max = Math.max(1, ...data.map((_, i) => value(i)));
  return (
    <div role="img" aria-label={label} className="flex items-end gap-[2px] h-32 w-full overflow-hidden">
      {data.map((d, i) => (
        <div key={d.key} className="flex-1 min-w-[2px] bg-zayro-primary/80 rounded-t-sm" style={{ height: `${(value(i) / max) * 100}%` }} title={`${d.label}: ${format(value(i))}`} />
      ))}
    </div>
  );
}

export function duration({ t }: AdminI18n, seconds: number | null): string {
  if (seconds === null) return '—';
  const s = Math.round(seconds);
  return s < 60 ? t('reports.duration.seconds', { seconds: s }) : t('reports.duration.minutes', { minutes: Math.floor(s / 60), seconds: String(s % 60).padStart(2, '0') });
}

const pct = ({ f }: AdminI18n, v: number | null) => (v === null ? '—' : f.percent(v, Math.abs(v) < 0.1 ? 1 : 0));

export function TabNav({ i18n, tabs, current, href }: { i18n: AdminI18n; tabs: readonly string[]; current: string; href: Href }) {
  return (
    <nav aria-label={i18n.t('reports.tabsLabel')} className="flex flex-wrap gap-1 mb-4 border-b border-zayro-border pb-2">
      {tabs.map((tab) => (
        <a key={tab} href={href({ tab, path: undefined, page: undefined, sort: undefined, dir: undefined, q: undefined })} className={`crm-btn ${current === tab ? 'crm-btn-primary' : ''}`} aria-current={current === tab ? 'page' : undefined}>
          {i18n.t.dynamic(`reports.tabs.${tab}`, tab)}
        </a>
      ))}
    </nav>
  );
}

function Pager({ i18n, page, total, size, href, found }: { i18n: AdminI18n; page: number; total: number; size: number; href: Href; found: string }) {
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 mt-3 text-sm">
      <span className="text-zayro-gray">{found}</span>
      {pages > 1 && (
        <span className="flex items-center gap-2">
          {page > 1 && (
            <a className="crm-btn" href={href({ page: String(page - 1) })}>
              {i18n.t('reports.pages.prev')}
            </a>
          )}
          <span>{i18n.t('reports.pages.pageOf', { page, pages })}</span>
          {page < pages && (
            <a className="crm-btn" href={href({ page: String(page + 1) })}>
              {i18n.t('reports.pages.next')}
            </a>
          )}
        </span>
      )}
    </div>
  );
}

const PAGE_COLS: PageSort[] = [...PAGE_SORTS];

export function PagesTable({
  i18n,
  rows,
  total,
  page,
  size,
  sort,
  dir,
  q,
  href,
  exportHref,
}: {
  i18n: AdminI18n;
  rows: PageRow[];
  total: number;
  page: number;
  size: number;
  sort: PageSort;
  dir: 'asc' | 'desc';
  q: string;
  href: Href;
  exportHref: string | null;
}) {
  const { t, f } = i18n;
  const cell = (r: PageRow, c: PageSort) => {
    switch (c) {
      case 'avgSeconds':
        return duration(i18n, r.avgSeconds);
      case 'bounceRate':
      case 'exitRate':
        return pct(i18n, r[c]);
      case 'revenue':
        return f.money(r.revenue);
      default:
        return f.number(r[c]);
    }
  };
  return (
    <Card
      title={
        <>
          {t('reports.pages.title')}
          <Info text={t('reports.pages.info')} />
        </>
      }
      actions={
        exportHref ? (
          <a className="crm-btn" href={exportHref} download>
            {t('common.actions.exportCsv')}
          </a>
        ) : null
      }
    >
      <form method="get" className="flex flex-wrap items-end gap-2 mb-3" role="search">
        {Object.entries(Object.fromEntries(new URLSearchParams(href({ q: undefined, page: undefined }).slice(1)))).map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        <div>
          <label className="field-label" htmlFor="pages-q">
            {t('reports.pages.search')}
          </label>
          <input id="pages-q" name="q" defaultValue={q} placeholder={t('reports.pages.searchPlaceholder')} maxLength={100} />
        </div>
        <button type="submit" className="crm-btn">
          {t('reports.pages.search')}
        </button>
      </form>
      <div className="overflow-x-auto">
        <table className="crm-table text-sm min-w-[1300px]">
          <thead>
            <tr>
              <th scope="col">{t('reports.pages.cols.page')}</th>
              {PAGE_COLS.map((c) => {
                const active = sort === c;
                const info = t(`reports.pages.colInfo.${c}`);
                return (
                  <th key={c} scope="col" aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                    <a href={href({ sort: c, dir: active && dir === 'desc' ? 'asc' : 'desc', page: undefined })} className="underline-offset-2 hover:underline" title={info || undefined}>
                      {t(`reports.pages.cols.${c}`)}
                      {active ? (dir === 'asc' ? ' ▲' : ' ▼') : ''}
                    </a>
                  </th>
                );
              })}
              <th scope="col">
                {t('reports.pages.cols.conversionRate')}
                <Info text={t('reports.pages.colInfo.conversionRate')} />
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={PAGE_COLS.length + 2} className="text-zayro-gray">
                  {t('reports.noData')}
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.path}>
                <th scope="row" className="text-left font-medium max-w-[280px]">
                  <a href={href({ path: r.path, page: undefined })} className="underline break-all">
                    {r.path}
                  </a>
                  <span className="block text-xs text-zayro-gray font-normal truncate">{r.title ?? t('reports.pages.untitled')}</span>
                </th>
                {PAGE_COLS.map((c) => (
                  <td key={c} className="tabular-nums">
                    {cell(r, c)}
                  </td>
                ))}
                <td className="tabular-nums">{pct(i18n, r.conversionRate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager i18n={i18n} page={page} total={total} size={size} href={href} found={t('reports.pages.found', { count: total })} />
    </Card>
  );
}

export function PageDetail({
  i18n,
  row,
  series,
  sources,
  href,
}: {
  i18n: AdminI18n;
  row: PageRow | null;
  series: { date: string; views: number }[];
  sources: { platform: string; source: string; medium: string; entrances: number; converted: number }[];
  href: Href;
}) {
  const { t, f } = i18n;
  const stats: [string, string][] = row
    ? [
        [t('reports.pages.cols.views'), f.number(row.views)],
        [t('reports.pages.cols.visitors'), f.number(row.visitors)],
        [t('reports.pages.cols.entrances'), f.number(row.entrances)],
        [t('reports.pages.cols.exits'), f.number(row.exits)],
        [t('reports.pages.cols.avgSeconds'), duration(i18n, row.avgSeconds)],
        [t('reports.pages.cols.bounceRate'), pct(i18n, row.bounceRate)],
        [t('reports.pages.cols.exitRate'), pct(i18n, row.exitRate)],
        [t('reports.pages.cols.ctaClicks'), f.number(row.ctaClicks)],
        [t('reports.pages.cols.bookingStarts'), f.number(row.bookingStarts)],
        [t('reports.pages.cols.checkouts'), f.number(row.checkouts)],
        [t('reports.pages.cols.purchases'), f.number(row.purchases)],
        [t('reports.pages.cols.leads'), f.number(row.leads)],
        [t('reports.pages.cols.conversionRate'), pct(i18n, row.conversionRate)],
        [t('reports.pages.cols.revenue'), f.money(row.revenue)],
      ]
    : [];
  return (
    <>
      <p className="mb-3">
        <a className="underline" href={href({ path: undefined })}>
          {t('reports.pages.back')}
        </a>
      </p>
      <Card title={t('reports.pages.detailTitle', { path: row?.path ?? '' })} className="mb-4">
        {row ? (
          <>
            {row.title && <p className="text-sm text-zayro-gray mb-3">{row.title}</p>}
            <dl className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-3 text-sm">
              {stats.map(([k, v]) => (
                <div key={k} className="border border-zayro-border rounded p-2">
                  <dt className="text-xs text-zayro-gray">{k}</dt>
                  <dd className="font-semibold tabular-nums">{v}</dd>
                </div>
              ))}
            </dl>
          </>
        ) : (
          <p className="text-sm text-zayro-gray">{t('reports.noData')}</p>
        )}
      </Card>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
        <Card title={t('reports.pages.viewsChart')}>
          <Bars data={series.map((s) => ({ key: s.date, label: f.dateShort(s.date) }))} value={(i) => series[i].views} label={t('reports.pages.viewsChartAria')} format={(v) => f.number(v)} />
        </Card>
        <Card title={t('reports.pages.sourcesTitle')}>
          <div className="crm-table-wrap">
            <table className="crm-table text-sm">
              <thead>
                <tr>
                  {(['platform', 'source', 'medium', 'entrances', 'converted'] as const).map((c) => (
                    <th key={c} scope="col">
                      {t(`reports.pages.sourceCols.${c}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sources.length === 0 && (
                  <tr>
                    <td colSpan={5} className="text-zayro-gray">
                      {t('reports.noData')}
                    </td>
                  </tr>
                )}
                {sources.map((s, i) => (
                  <tr key={`${s.platform}-${s.source}-${s.medium}-${i}`}>
                    <td>{t.dynamic(`analytics.platforms.${s.platform}`, s.platform)}</td>
                    <td className="break-all">{s.source}</td>
                    <td className="break-all">{s.medium}</td>
                    <td>{f.number(s.entrances)}</td>
                    <td>{f.number(s.converted)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </>
  );
}

export function EngagementTables({ i18n, events, buttons }: { i18n: AdminI18n; events: { name: string; events: number; sessions: number }[]; buttons: { button: string; location: string | null; clicks: number }[] }) {
  const { t, f } = i18n;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
      <Card
        title={
          <>
            {t('reports.engagement.eventsTitle')}
            <Info text={t('reports.engagement.eventsInfo')} />
          </>
        }
      >
        <div className="crm-table-wrap">
          <table className="crm-table text-sm">
            <thead>
              <tr>
                {(['event', 'events', 'sessions'] as const).map((c) => (
                  <th key={c} scope="col">
                    {t(`reports.engagement.cols.${c}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {events.length === 0 && (
                <tr>
                  <td colSpan={3} className="text-zayro-gray">
                    {t('reports.noData')}
                  </td>
                </tr>
              )}
              {events.map((e) => (
                <tr key={e.name}>
                  <td>
                    {t.dynamic(`reports.engagement.events.${e.name}`, e.name)} <code className="text-xs text-zayro-gray">{e.name}</code>
                  </td>
                  <td>{f.number(e.events)}</td>
                  <td>{f.number(e.sessions)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title={t('reports.engagement.buttonsTitle')}>
        <div className="crm-table-wrap">
          <table className="crm-table text-sm">
            <thead>
              <tr>
                {(['button', 'location', 'clicks'] as const).map((c) => (
                  <th key={c} scope="col">
                    {t(`reports.engagement.buttonCols.${c}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {buttons.length === 0 && (
                <tr>
                  <td colSpan={3} className="text-zayro-gray">
                    {t('reports.noData')}
                  </td>
                </tr>
              )}
              {buttons.map((b, i) => (
                <tr key={`${b.button}-${b.location}-${i}`}>
                  <td className="break-all">{b.button}</td>
                  <td className="break-all">{b.location ?? '—'}</td>
                  <td>{f.number(b.clicks)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

export function FunnelTable({
  i18n,
  title,
  steps,
}: {
  i18n: AdminI18n;
  title: string;
  steps: { key: string; label: string; definition: string; population: string; value: number }[];
}) {
  const { t, f } = i18n;
  const first = steps[0]?.value ?? 0;
  return (
    <Card title={title} className="mb-4">
      <div className="overflow-x-auto">
        <table className="crm-table text-sm min-w-[640px]">
          <thead>
            <tr>
              {(['step', 'count', 'ofFirst', 'stepConversion', 'dropOff'] as const).map((c) => (
                <th key={c} scope="col">
                  {t(`reports.funnels.cols.${c}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {steps.map((s, i) => {
              const prev = i > 0 ? steps[i - 1].value : null;
              return (
                <tr key={s.key}>
                  <th scope="row" className="text-left font-medium">
                    {t.dynamic(`analytics.funnels.steps.${s.key}.label`, s.label)}
                    <Info text={t.dynamic(`analytics.funnels.steps.${s.key}.definition`, s.definition)} />
                    <div className="h-1.5 bg-slate-100 rounded mt-1" aria-hidden="true">
                      <div className="h-1.5 bg-zayro-primary rounded" style={{ width: `${first > 0 ? Math.min(100, (s.value / first) * 100) : 0}%` }} />
                    </div>
                  </th>
                  <td className="tabular-nums">
                    {f.number(s.value)} <span className="text-xs text-zayro-gray">{t.dynamic(`analytics.funnels.population.${s.population}`, s.population)}</span>
                  </td>
                  <td className="tabular-nums">{pct(i18n, first > 0 ? s.value / first : null)}</td>
                  <td className="tabular-nums">{pct(i18n, prev ? s.value / prev : null)}</td>
                  <td className="tabular-nums">{prev === null ? '—' : f.number(Math.max(0, prev - s.value))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function regionName(locale: string, code: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function AudienceTables({ i18n, data }: { i18n: AdminI18n; data: Record<AudienceDimension, AudienceRow[]> }) {
  const { t, f } = i18n;
  const label = (dim: AudienceDimension, key: string | null) => {
    if (key === null) return t('reports.audience.unknown');
    if (dim === 'country') return `${regionName(i18n.locale, key)} (${key})`;
    if (dim === 'region') {
      const [country, sub] = key.split('-');
      return sub ? `${regionName(i18n.locale, country)} · ${sub}` : regionName(i18n.locale, country);
    }
    if (dim === 'device') return t.dynamic(`analytics.segments.devices.${key}`, key);
    return key;
  };
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
      {(Object.keys(data) as AudienceDimension[]).map((dim) => (
        <Card key={dim} title={t(`reports.audience.titles.${dim}`)}>
          <div className="crm-table-wrap">
            <table className="crm-table text-sm">
              <thead>
                <tr>
                  {(['value', 'sessions', 'visitors', 'engagedRate', 'converted', 'conversionRate'] as const).map((c) => (
                    <th key={c} scope="col">
                      {t(`reports.audience.cols.${c}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data[dim].length === 0 && (
                  <tr>
                    <td colSpan={6} className="text-zayro-gray">
                      {t('reports.noData')}
                    </td>
                  </tr>
                )}
                {data[dim].map((r) => (
                  <tr key={r.key ?? '—'}>
                    <td className={r.key === null ? 'text-zayro-gray' : ''}>{label(dim, r.key)}</td>
                    <td>{f.number(r.sessions)}</td>
                    <td>{f.number(r.visitors)}</td>
                    <td>{pct(i18n, r.engagedRate)}</td>
                    <td>{f.number(r.converted)}</td>
                    <td>{pct(i18n, r.conversionRate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ))}
    </div>
  );
}

export function ActivityTable({ i18n, rows, total, page, size, href }: { i18n: AdminI18n; rows: ActivityRow[]; total: number; page: number; size: number; href: Href }) {
  const { t, f } = i18n;
  return (
    <Card
      title={
        <>
          {t('reports.activity.title')}
          <Info text={t('reports.activity.info')} />
        </>
      }
    >
      <p className="text-sm text-zayro-gray mb-3">{t('reports.activity.info')}</p>
      <div className="overflow-x-auto">
        <table className="crm-table text-sm min-w-[1100px]">
          <thead>
            <tr>
              {(['ref', 'started', 'duration', 'pages', 'source', 'device', 'location', 'milestones'] as const).map((c) => (
                <th key={c} scope="col">
                  {t(`reports.activity.cols.${c}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={8} className="text-zayro-gray">
                  {t('reports.noData')}
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.ref + r.startedAt}>
                <td>
                  <code>{r.ref}</code>
                  <span className="block text-xs text-zayro-gray">
                    {r.returning ? t('reports.activity.returning') : t('reports.activity.newVisitor')}
                    {r.engaged && ` · ${t('reports.activity.engaged')}`}
                    {r.converted && ` · ${t('reports.activity.converted')}`}
                  </span>
                </td>
                <td className="whitespace-nowrap">{f.instant(r.startedAt)}</td>
                <td className="tabular-nums">{duration(i18n, r.seconds)}</td>
                <td className="max-w-[320px]">
                  <span className="text-xs break-all">{r.pages.join(' → ') || '—'}</span>
                  <span className="block text-xs text-zayro-gray">{f.number(r.pageViews)}</span>
                </td>
                <td className="break-all">
                  {t.dynamic(`analytics.platforms.${r.platform ?? 'direct'}`, r.platform ?? 'direct')}
                  <span className="block text-xs text-zayro-gray">
                    {[r.source, r.medium, r.campaign].filter(Boolean).join(' / ') || '—'}
                  </span>
                </td>
                <td>
                  {t.dynamic(`analytics.segments.devices.${r.device ?? 'other'}`, r.device ?? 'other')}
                  <span className="block text-xs text-zayro-gray">{[r.browser, r.os].filter(Boolean).join(' · ') || '—'}</span>
                </td>
                <td>{r.country ? `${regionName(i18n.locale, r.country)}${r.region ? ` · ${r.region}` : ''}` : t('reports.audience.unknown')}</td>
                <td className="text-xs">{r.milestones.map((m) => t.dynamic(`reports.engagement.events.${m}`, m)).join(', ') || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager i18n={i18n} page={page} total={total} size={size} href={href} found={t('reports.activity.found', { count: total })} />
    </Card>
  );
}

/**
 * Per-destination delivery status (Analytics → Diagnostics and the Tracking
 * page). Error text and missing env variable names (never values) only for
 * integrations.read.
 */
export function DeliveryStatus({
  i18n,
  statuses,
  health,
  ownerView,
  canRetry,
  vendorsOff,
}: {
  i18n: AdminI18n;
  statuses: ReturnType<typeof allDestinationStatuses>;
  health: Awaited<ReturnType<typeof deliveryHealth>>;
  ownerView: boolean;
  canRetry: boolean;
  vendorsOff: boolean;
}) {
  const { t, f } = i18n;
  const num = (v: number) => f.number(v);
  const name = (key: string, fallback: string) => t.dynamic(`analytics.destinations.names.${key}`, fallback);
  return (
    <Card title={t('analytics.destinations.title')} actions={canRetry ? <AnalyticsRetryButton /> : null} className="mb-4">
      {ownerView && vendorsOff && <p className="text-sm font-medium text-amber-800 mb-2">{t('analytics.destinations.vendorsOff')}</p>}
      <p className="text-sm text-zayro-gray mb-3">
        {t('analytics.destinations.note')}
        {!ownerView && ` ${t('analytics.destinations.ownersOnly')}`}
      </p>
      <div className="overflow-x-auto">
        <table className="crm-table text-sm min-w-[860px]">
          <thead>
            <tr>
              {(['destination', 'channel', 'status', 'delivered', 'pending', 'failed'] as const).map((h) => (
                <th key={h} scope="col">
                  {t(`analytics.destinations.cols.${h}`)}
                </th>
              ))}
              <th scope="col">{t('reports.delivery.dead')}</th>
              <th scope="col">{t('analytics.destinations.cols.skipped')}</th>
              <th scope="col">{t('analytics.destinations.cols.last')}</th>
              {ownerView && <th scope="col">{t('analytics.destinations.cols.error')}</th>}
            </tr>
          </thead>
          <tbody>
            {statuses.map((s) => {
              const rows = health.rows.filter((r) => r.destination === s.destination);
              const count = (st: string[]) => rows.filter((r) => st.includes(r.status)).reduce((a, r) => a + r.n, 0);
              const last = rows.map((r) => r.last_ok).filter(Boolean).sort().pop();
              const err = rows.find((r) => r.last_error)?.last_error;
              return (
                <tr key={s.destination}>
                  <th scope="row" className="text-left font-medium">
                    {name(s.destination, s.label)}
                  </th>
                  <td>{t(`analytics.destinations.channels.${s.channel}`)}</td>
                  <td>{s.configured ? (s.testMode ? t('analytics.destinations.configuredTest') : t('analytics.destinations.configured')) : t('analytics.destinations.notConfigured')}</td>
                  <td>{num(count(['delivered']))}</td>
                  <td>{num(count(['pending']))}</td>
                  <td>{num(count(['failed']))}</td>
                  <td className={count(['dead']) ? 'text-red-700 font-semibold' : ''}>{num(count(['dead']))}</td>
                  <td>{num(count(['skipped']))}</td>
                  <td>{last ? f.instant(last) : '—'}</td>
                  {ownerView && <td className="text-xs break-all">{err ?? (s.missing.length ? t('analytics.destinations.missing', { names: s.missing.join(', ') }) : '—')}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-sm mt-3">
        {t('analytics.destinations.dedup', {
          list: health.dedup.map((d) => `${t.dynamic(`analytics.platforms.${d.platform}`, d.platform)} ${pct(i18n, d.coverage)}`).join(' · '),
          epik: pct(i18n, health.missingEpikShare),
        })}
      </p>
    </Card>
  );
}
