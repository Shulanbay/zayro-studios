import { describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'fs';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { applyMigrations } from '../../../scripts/migrationRunner.mjs';

// Real Postgres (PGlite, in-process) — verifies the SQL itself, including
// the enum-value-then-use sequence that only works when each migration
// commits separately.

function clientFor(db: PGlite) {
  return {
    exec: async (text: string, params: unknown[] = []) => (await db.query(text, params as any[])).rows as any[],
    transaction: (fn: (exec: (text: string, params?: unknown[]) => Promise<any[]>) => Promise<void>) =>
      db.transaction(async (tx) => {
        await fn(async (text, params = []) => (await tx.query(text, params as any[])).rows as any[]);
      }),
  };
}

const PROD_PODCAST_SEED = `
  INSERT INTO services (name, description, base_price, duration_minutes, category, features) VALUES
  ('Single Podcaster', '1 camera, 1 microphone, Recording Only', 170, 60, 'podcast', '["1 camera","1 microphone","Recording Only"]'),
  ('Podcast Pro', '3 cameras, 2 microphones, Recording Only', 200, 60, 'podcast', '["3 cameras","2 microphones","Recording Only"]'),
  ('Full Podcast Package', 'Recording + Professional Editing', 450, 60, 'podcast', '["Recording","Professional Editing"]');
`;

/** A database in the state production is in today: 0000 + 0001 applied, three podcast services. */
async function productionLikeDb() {
  const db = new PGlite();
  const all = readMigrationFiles({ migrationsFolder: './drizzle' });
  await db.exec('CREATE SCHEMA drizzle; CREATE TABLE drizzle.__drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)');
  for (const m of all.slice(0, 2)) {
    for (const stmt of m.sql) if (stmt.trim()) await db.exec(stmt);
    await db.query('INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)', [m.hash, m.folderMillis]);
  }
  await db.exec(PROD_PODCAST_SEED);
  return db;
}

async function services(db: PGlite) {
  const res = await db.query<any>(
    'SELECT name, base_price::float AS price, duration_minutes, category::text, is_active, badge, session_count, validity_days, package_type, package_base_service_id, features FROM services ORDER BY id'
  );
  return res.rows;
}

/** Journal timestamp of 0019 (premium repricing): earlier tests check the catalog as it was before it. */
const BEFORE_0019 = 1791340000000;

describe('migrations 0002 + 0003 on a production-like database', () => {
  it('adds photography, packages and the tour without touching existing prices', async () => {
    const db = await productionLikeDb();
    const applied = await applyMigrations(clientFor(db), { migrationsFolder: './drizzle', before: BEFORE_0019 });
    // 0002, 0003, 0004 (admin audit log enum value), the CRM migrations 0005-0008, 0009 (intake + add-ons) and 0010 (setups), 0011 (add-on prices), 0012 (photoshoot length), 0013 (camera price), 0014 (new setups), 0015 (editing price), 0016-0017 and 0018 (marketing analytics).
    expect(applied).toHaveLength(17);

    const rows = await services(db);
    const byName = Object.fromEntries(rows.map((r) => [r.name, r]));

    // Existing podcast prices preserved
    expect(byName['Single Podcaster'].price).toBe(170);
    expect(byName['Podcast Pro'].price).toBe(200);
    expect(byName['Full Podcast Package'].price).toBe(450);
    // 0016: the approved package copy replaces untouched seed text (never prices).
    expect(byName['Single Podcaster'].features).toContain('Videographer / studio technician');
    expect(byName['Single Podcaster'].features).not.toContain('Recording Only');
    expect(byName['Full Podcast Package'].features).toContain('Your edited episode will be delivered within 3 business days.');
    expect(byName['Full Podcast Package'].features).not.toContain('Edited full episode within 3 days');
    expect(byName['Podcast Pro'].badge).toBe('Most Popular');
    // 0017: cameras each package includes (drives the 3-camera limit).
    const cams = (await db.query<{ name: string; c: number }>("SELECT name, (metadata->>'includedCameras')::int AS c FROM services WHERE category = 'podcast'")).rows;
    expect(Object.fromEntries(cams.map((r) => [r.name, r.c]))).toMatchObject({ 'Single Podcaster': 1, 'Podcast Pro': 3, 'Full Podcast Package': 3 });
    expect(byName['Podcast Pro'].features).toContain('Up to 3 cameras');
    expect(byName['Podcast Pro'].features).toContain('Up to 2 microphones');

    // Photography
    expect(byName['Headshot Session']).toMatchObject({ price: 250, duration_minutes: 45, category: 'photography' });
    expect(byName['Studio Photoshoot']).toMatchObject({ price: 350, duration_minutes: 60, category: 'photography' });
    expect(byName['Studio Photoshoot'].features[0]).toBe('Up to 1 hour'); // 90 minutes until 0012
    expect(byName['Brand Content Session']).toMatchObject({
      price: 550,
      duration_minutes: 120,
      category: 'photography',
      badge: 'Most Popular',
    });

    // Tour
    expect(byName['Free Studio Tour']).toMatchObject({ price: 0, duration_minutes: 15, category: 'tour', is_active: true }); // 30 in 0003, 15 since 0009

    // Packages
    const podcastProId = (await db.query<any>("SELECT id FROM services WHERE name = 'Podcast Pro'")).rows[0].id;
    const fullId = (await db.query<any>("SELECT id FROM services WHERE name = 'Full Podcast Package'")).rows[0].id;
    expect(byName['2 Sessions per Month']).toMatchObject({ price: 360, session_count: 2, validity_days: 30, package_type: 'studio_recording', package_base_service_id: podcastProId, category: 'package' });
    expect(byName['4 Sessions per Month']).toMatchObject({ price: 680, session_count: 4, badge: 'Most Popular' });
    expect(byName['8 Sessions per Month']).toMatchObject({ price: 1280, session_count: 8 });
    expect(byName['2 Full Production Sessions']).toMatchObject({ price: 810, session_count: 2, package_type: 'full_production', package_base_service_id: fullId });
    expect(byName['4 Full Production Sessions']).toMatchObject({ price: 1530, session_count: 4, badge: 'Best Value' });
    expect(byName['8 Full Production Sessions']).toMatchObject({ price: 2880, session_count: 8 });

    const enumValues = (await db.query<any>('SELECT enum_range(null::service_category)::text AS v')).rows[0].v;
    expect(enumValues).toBe('{podcast,video,livestream,editing,tour,photography,package}');
  });

  it('is idempotent: a second run applies nothing and duplicates nothing', async () => {
    const db = await productionLikeDb();
    await applyMigrations(clientFor(db), { migrationsFolder: './drizzle' });
    const before = await services(db);
    const again = await applyMigrations(clientFor(db), { migrationsFolder: './drizzle' });
    expect(again).toEqual([]);
    expect(await services(db)).toEqual(before);
    expect(before).toHaveLength(13);
  });

  it('re-running the SQL of 0002/0003 directly is also harmless (owner edits are kept)', async () => {
    const db = await productionLikeDb();
    await applyMigrations(clientFor(db), { migrationsFolder: './drizzle' });
    await db.query("UPDATE services SET base_price = 275, features = '[\"custom\"]' WHERE name = 'Headshot Session'");
    for (const file of ['0002_service_catalog_columns.sql', '0003_pricing_catalog.sql']) {
      for (const stmt of readFileSync(`drizzle/${file}`, 'utf8').split('--> statement-breakpoint')) {
        if (stmt.trim()) await db.exec(stmt);
      }
    }
    const rows = await services(db);
    expect(rows).toHaveLength(13);
    expect(rows.find((r) => r.name === 'Headshot Session')).toMatchObject({ price: 275, features: ['custom'] });
  });

  it('0016 keeps package copy edited in the CRM and never touches prices', async () => {
    const db = await productionLikeDb();
    await db.exec(`UPDATE services SET features = '["custom copy"]', base_price = 185 WHERE name = 'Single Podcaster'`);
    await applyMigrations(clientFor(db), { migrationsFolder: './drizzle', before: BEFORE_0019 });
    const byName = Object.fromEntries((await services(db)).map((r) => [r.name, r]));
    expect(byName['Single Podcaster']).toMatchObject({ price: 185, features: ['custom copy'] });
    // Re-running 0016 by hand changes nothing.
    const before = await services(db);
    for (const stmt of readFileSync('drizzle/0016_customer_self_service.sql', 'utf8').split('--> statement-breakpoint')) if (stmt.trim()) await db.exec(stmt);
    expect(await services(db)).toEqual(before);
    const checks = (await db.query<{ conname: string; def: string }>(
      "SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname IN ('refunds_source_check','purchases_type_check','temporary_holds_kind_check')"
    )).rows;
    expect(checks.find((c) => c.conname === 'refunds_source_check')?.def).toContain('customer');
    expect(checks.find((c) => c.conname === 'purchases_type_check')?.def).toContain('extension');
  });

  it('0017 keeps CRM-set camera counts and other metadata; business-days copy only on the untouched Full package bullet', async () => {
    const db = await productionLikeDb();
    // Apply everything up to 0016, then simulate CRM edits before 0017 runs.
    const all = readMigrationFiles({ migrationsFolder: './drizzle' });
    const upTo16 = all.filter((m) => m.folderMillis < 1791320000000);
    for (const m of upTo16.slice(2)) {
      for (const stmt of m.sql) if (stmt.trim()) await db.exec(stmt);
      await db.query('INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)', [m.hash, m.folderMillis]);
    }
    await db.exec(`UPDATE services SET metadata = '{"includedCameras": 2, "note": "crm"}' WHERE name = 'Single Podcaster'`);
    await db.exec(`UPDATE services SET metadata = '{"note": "keep"}' WHERE name = 'Podcast Pro'`);
    await db.exec(`UPDATE services SET features = '["custom full copy"]' WHERE name = 'Full Podcast Package'`);
    const applied = await applyMigrations(clientFor(db), { migrationsFolder: './drizzle', before: BEFORE_0019 });
    expect(applied).toHaveLength(2); // 0017 + 0018 (analytics tables only)
    const rows = Object.fromEntries((await db.query<any>("SELECT name, metadata, features FROM services WHERE category = 'podcast'")).rows.map((r) => [r.name, r]));
    expect(rows['Single Podcaster'].metadata).toEqual({ includedCameras: 2, note: 'crm' });
    expect(rows['Podcast Pro'].metadata).toEqual({ note: 'keep', includedCameras: 3 });
    expect(rows['Full Podcast Package'].features).toEqual(['custom full copy']);
    // Running 0017 again by hand changes nothing.
    const before = (await db.query<any>('SELECT id, metadata, features FROM services ORDER BY id')).rows;
    for (const stmt of readFileSync('drizzle/0017_camera_limit_business_days.sql', 'utf8').split('--> statement-breakpoint')) if (stmt.trim()) await db.exec(stmt);
    expect((await db.query<any>('SELECT id, metadata, features FROM services ORDER BY id')).rows).toEqual(before);
  });

  it('0019 reprices and renames the three podcast packages, 0020 restores the 1-hour minimum; both idempotent', async () => {
    const db = await productionLikeDb();
    await applyMigrations(clientFor(db), { migrationsFolder: './drizzle' });
    const rows = Object.fromEntries(
      (await db.query<any>("SELECT name, base_price::float AS price, duration_minutes, badge, metadata, features FROM services WHERE category = 'podcast'")).rows.map((r) => [r.name, r])
    );
    expect(Object.keys(rows).sort()).toEqual(['Full Production', 'Podcast Pro', 'Solo Session']);
    expect(rows['Solo Session']).toMatchObject({ price: 200, duration_minutes: 60, badge: null });
    // 0019 added a 2-hour minimum; 0020 removed it again (1 hour).
    expect(rows['Solo Session'].metadata).toMatchObject({ pricingUnit: 'hour', includedCameras: 1 });
    expect(rows['Solo Session'].metadata.minHours).toBeUndefined();
    expect(rows['Podcast Pro']).toMatchObject({ price: 250, duration_minutes: 60, badge: 'Most Popular' });
    expect(rows['Podcast Pro'].metadata).toMatchObject({ includedCameras: 3 });
    expect(rows['Podcast Pro'].metadata.minHours).toBeUndefined();
    expect(rows['Full Production']).toMatchObject({ price: 550, duration_minutes: 120, badge: 'Premium Experience' });
    expect(rows['Full Production'].metadata).toMatchObject({ pricingUnit: 'episode', includesEditing: true, includedCameras: 3 });
    expect(rows['Full Production'].metadata.minHours).toBeUndefined();
    expect(rows['Full Production'].features).toContain('Up to 2 hours of recording');
    expect(rows['Podcast Pro'].features).toContain('Dedicated camera/audio operator');
    // Running it again changes nothing.
    const before = (await db.query<any>('SELECT id, name, base_price, duration_minutes, badge, metadata, features FROM services ORDER BY id')).rows;
    for (const file of ['drizzle/0019_premium_podcast_pricing.sql', 'drizzle/0020_one_hour_minimum.sql'])
      for (const stmt of readFileSync(file, 'utf8').split('--> statement-breakpoint')) if (stmt.trim()) await db.exec(stmt);
    const after = (await db.query<any>('SELECT id, name, base_price, duration_minutes, badge, metadata, features FROM services ORDER BY id')).rows;
    expect(after).toEqual(before);
  });

  it('works on an empty database (packages simply have no base service yet)', async () => {
    const db = new PGlite();
    const applied = await applyMigrations(clientFor(db), { migrationsFolder: './drizzle' });
    expect(applied).toHaveLength(28);
    const rows = await services(db);
    expect(rows.filter((r) => r.category === 'podcast').map((r) => r.name).sort()).toEqual(['Full Production', 'Podcast Pro', 'Solo Session']);
    expect(rows.filter((r) => r.category === 'package').every((r) => r.package_base_service_id !== null)).toBe(true);
    expect(rows.filter((r) => r.category === 'photography')).toHaveLength(3);
  });

  it('0004 adds the admin integration type so cancellations can be audited', async () => {
    const db = await productionLikeDb();
    await applyMigrations(clientFor(db), { migrationsFolder: './drizzle' });
    const res = await db.query<{ v: string }>("SELECT unnest(enum_range(NULL::integration_type))::text AS v");
    expect(res.rows.map((r) => r.v)).toEqual(['stripe', 'google_calendar', 'google_sheets', 'email', 'admin']);
    await db.query("INSERT INTO integration_logs (integration_type, status) VALUES ('admin', 'success')");
  });
});
