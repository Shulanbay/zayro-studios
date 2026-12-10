import { redirect } from 'next/navigation';
import { and, desc, ilike, isNotNull, isNull, or } from 'drizzle-orm';
import { db } from '@/lib/db';
import { utmLinks } from '@/lib/db/schema';
import { getAdminContext } from '@/lib/crm/auth';
import { Forbidden, PageHeader } from '@/components/crm/ui';
import { getAdminI18n } from '@/lib/i18n/server';
import { SITE_URL } from '@/lib/seo';
import { publishedSlugs } from '@/lib/marketing/pages';
import UtmBuilder from '@/components/marketing/admin/UtmBuilder';

export const dynamic = 'force-dynamic';

export default async function UtmPage({ searchParams }: { searchParams: { q?: string; archived?: string } }) {
  const admin = await getAdminContext();
  if (!admin) redirect('/admin/login');
  if (!admin.can('analytics.read')) return <Forbidden what="marketing analytics" />;
  const { t } = getAdminI18n(admin);
  const q = (searchParams.q ?? '').trim().slice(0, 100);
  const showArchived = searchParams.archived === '1';
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const where = and(
    showArchived ? isNotNull(utmLinks.archived_at) : isNull(utmLinks.archived_at),
    q ? or(ilike(utmLinks.name, like), ilike(utmLinks.url, like), ilike(utmLinks.utm_campaign, like), ilike(utmLinks.created_by, like)) : undefined
  );
  const [slugs, saved] = await Promise.all([publishedSlugs(), db.select().from(utmLinks).where(where).orderBy(desc(utmLinks.created_at)).limit(200).catch(() => [])]);
  const paths = ['/', '/pricing', '/booking', '/booking?category=tour', '/packages', '/contact', ...slugs.filter((s) => s.slug !== 'home').map((s) => `/${s.slug}`)];
  return (
    <>
      <PageHeader title={t('common.nav.utm')} description={t('utm.description')} />
      <UtmBuilder origin={SITE_URL} paths={paths} saved={saved.map((l) => ({ id: l.id, name: l.name, url: l.url, platform: l.platform, created_by: l.created_by, created_at: l.created_at.toISOString(), archived: !!l.archived_at }))} q={q} showArchived={showArchived} />
    </>
  );
}
