import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { utmLinks } from '@/lib/db/schema';
import { readJsonObject, requirePermission } from '@/lib/crm/auth';
import { looksLikePii } from '@/lib/analytics/attribution';

export const dynamic = 'force-dynamic';

const schema = z.object({
  name: z.string().trim().min(1).max(150),
  url: z.string().trim().max(2000).url().refine((u) => /^https:\/\//.test(u), 'https only'),
  platform: z.string().trim().max(30).nullable().optional(),
  utm_campaign: z.string().trim().max(150).nullable().optional(),
});

/** True when the link's name or UTM values carry an email or phone number (utm_id may be a long numeric campaign ID). */
function carriesPii(name: string, url: string): boolean {
  if (looksLikePii(name)) return true;
  const params = new URL(url).searchParams;
  return ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'].some((k) => looksLikePii(params.get(k) ?? ''));
}

/** Saved tracking links (UTM builder library). */
export async function POST(request: NextRequest) {
  const guard = await requirePermission(request, 'analytics.read');
  if (!guard.ok) return guard.response;
  const parsed = schema.safeParse(await readJsonObject(request));
  if (!parsed.success) return NextResponse.json({ error: `Invalid ${String(parsed.error.issues[0]?.path[0] ?? 'input')}` }, { status: 400 });
  if (carriesPii(parsed.data.name, parsed.data.url)) return NextResponse.json({ error: 'Links must not contain personal data' }, { status: 400 });
  const [link] = await db.insert(utmLinks).values({ ...parsed.data, created_by: guard.admin.email }).returning();
  return NextResponse.json({ id: link.id, message: 'Link saved' });
}

const archiveSchema = z.object({ id: z.string().uuid(), archived: z.boolean() });

/** Archive / restore a saved link (kept for history; archived links are hidden by default). */
export async function PATCH(request: NextRequest) {
  const guard = await requirePermission(request, 'analytics.read');
  if (!guard.ok) return guard.response;
  const parsed = archiveSchema.safeParse(await readJsonObject(request));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid input' }, { status: 400 });
  const rows = await db.update(utmLinks).set({ archived_at: parsed.data.archived ? new Date() : null }).where(eq(utmLinks.id, parsed.data.id)).returning({ id: utmLinks.id });
  if (!rows.length) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ message: parsed.data.archived ? 'Link archived' : 'Link restored' });
}

export async function DELETE(request: NextRequest) {
  const guard = await requirePermission(request, 'analytics.read');
  if (!guard.ok) return guard.response;
  const id = request.nextUrl.searchParams.get('id') ?? '';
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });
  await db.delete(utmLinks).where(eq(utmLinks.id, id));
  return NextResponse.json({ message: 'Deleted' });
}
