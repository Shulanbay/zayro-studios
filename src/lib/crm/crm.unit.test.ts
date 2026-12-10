import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { csvCell, toCsv } from './csv';
import { bookingConfirmation, cancellationNotice, esc, ownerNewBooking } from './emailTemplates';
import { addDays, dayOfWeek, isDateString, minutesIntoDay, tzOffsetMinutes, utcToWall, wallTimeToUtc } from './time';
import { sanitizeForAudit, diffFields } from './audit';
import { ALL_PERMISSIONS, hasPermission, normalizePermissions, SYSTEM_ROLE_PERMISSIONS } from './permissions';
import { decimalToCents, formatCents, parseMoneyInput, taxCents } from './money';
import { computePricing } from '@/lib/pricing';
import { rateLimitKey } from './rateLimit';
import { generateOrderNumber, orderNumberForBooking } from './purchases';

describe('CSV export', () => {
  it('quotes commas, quotes and newlines (RFC 4180)', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line1\nline2')).toBe('"line1\nline2"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(12.5)).toBe('12.5');
  });

  it('neutralises spreadsheet formulas in text cells', () => {
    for (const evil of ['=HYPERLINK("http://x","click")', '+1+1', '-2+3', '@SUM(A1)', '\tcmd', '\r=1']) {
      const cell = csvCell(evil);
      expect(cell.replace(/^"/, '').startsWith("'")).toBe(true);
    }
    // Real numbers stay numbers, including negatives.
    expect(csvCell(-12)).toBe('-12');
  });

  it('writes a UTF-8 BOM, a header row and CRLF lines', () => {
    const out = toCsv([{ header: 'Name', value: (r: { n: string }) => r.n }], [{ n: 'Léa' }, { n: '=cmd' }]);
    expect(out.startsWith('﻿Name\r\n')).toBe(true);
    expect(out).toContain('Léa\r\n');
    expect(out).toContain("'=cmd\r\n");
  });
});

describe('email templates', () => {
  const base = {
    bookingId: 'ZAY-ABC',
    firstName: '<script>alert(1)</script>',
    lastName: 'O"Neil',
    email: 'x@example.com',
    phone: '1',
    serviceName: 'Podcast Pro',
    date: '2030-03-10',
    startTime: '10:00',
    endTime: '11:00',
    totalCents: 21775,
    isTour: false,
    notes: '<img src=x onerror=alert(1)>',
    address: '40 W 37th St',
    contactEmail: 'hello@zayro.studio',
  };

  it('escapes every customer-supplied value', () => {
    for (const email of [bookingConfirmation(base), ownerNewBooking({ ...base, source: 'individual' }), cancellationNotice(base)]) {
      expect(email.html).not.toContain('<script>');
      expect(email.html).not.toContain('<img src=x');
      expect(email.html).toContain('&lt;script&gt;');
    }
    expect(esc(`<a href="x">'`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;');
  });

  it('uses the tour variant for studio tours and shows ET times', () => {
    const tour = bookingConfirmation({ ...base, firstName: 'Ann', isTour: true, totalCents: 0 });
    expect(tour.subject).toMatch(/tour/i);
    expect(tour.text).toContain('10:00 AM – 11:00 AM ET');
    const paid = bookingConfirmation({ ...base, firstName: 'Ann' });
    expect(paid.text).toContain('USD 217.75');
    // The tour length comes from the booked slot, not a fixed text.
    const short = bookingConfirmation({ ...base, firstName: 'Ann', isTour: true, totalCents: 0, startTime: '11:00', endTime: '11:15' });
    expect(short.text).toContain('about 15 minutes');
  });
});

describe('studio time (America/New_York)', () => {
  it('converts wall-clock ↔ UTC across both DST transitions', () => {
    expect(wallTimeToUtc('2030-01-15', '10:00').toISOString()).toBe('2030-01-15T15:00:00.000Z'); // EST
    expect(wallTimeToUtc('2030-07-15', '10:00').toISOString()).toBe('2030-07-15T14:00:00.000Z'); // EDT
    // Spring forward 2030-03-10 02:00 → 03:00
    expect(wallTimeToUtc('2030-03-10', '01:30').toISOString()).toBe('2030-03-10T06:30:00.000Z');
    expect(wallTimeToUtc('2030-03-10', '03:30').toISOString()).toBe('2030-03-10T07:30:00.000Z');
    // Fall back 2030-11-03 02:00 → 01:00
    expect(wallTimeToUtc('2030-11-03', '00:30').toISOString()).toBe('2030-11-03T04:30:00.000Z');
    expect(wallTimeToUtc('2030-11-03', '03:00').toISOString()).toBe('2030-11-03T08:00:00.000Z');
    expect(utcToWall(new Date('2030-07-15T14:00:00Z'))).toMatchObject({ date: '2030-07-15', time: '10:00' });
    expect(tzOffsetMinutes(new Date('2030-01-15T12:00:00Z'))).toBe(-300);
    expect(tzOffsetMinutes(new Date('2030-07-15T12:00:00Z'))).toBe(-240);
  });

  it('round-trips every business hour of a DST day', () => {
    for (const date of ['2030-03-10', '2030-11-03']) {
      for (let h = 8; h < 22; h++) {
        const t = `${String(h).padStart(2, '0')}:00`;
        expect(utcToWall(wallTimeToUtc(date, t))).toMatchObject({ date, time: t });
      }
    }
  });

  it('measures instants from the start of a studio day', () => {
    expect(minutesIntoDay(new Date('2030-07-01T17:00:00Z'), '2030-07-01')).toBe(13 * 60);
    expect(minutesIntoDay(new Date('2030-07-02T04:30:00Z'), '2030-07-01')).toBe(24 * 60 + 30);
    expect(minutesIntoDay(new Date('2030-07-01T03:00:00Z'), '2030-07-01')).toBe(-60);
  });

  it('validates and walks calendar dates', () => {
    expect(isDateString('2030-02-29')).toBe(false);
    expect(isDateString('2032-02-29')).toBe(true);
    expect(addDays('2030-12-31', 1)).toBe('2031-01-01');
    expect(dayOfWeek('2030-03-10')).toBe('Sunday');
  });
});

describe('audit payloads', () => {
  it('drops secret-looking keys and truncates', () => {
    const out = sanitizeForAudit({
      email: 'a@b.c',
      apiKey: 'x',
      stripe_secret: 'sk_live_1',
      nested: { password: 'p', token: 't', ok: 1, card: { number: '4242' } },
      long: 'x'.repeat(5000),
    }) as Record<string, any>;
    expect(out).toMatchObject({ email: 'a@b.c', nested: { ok: 1 } });
    expect(JSON.stringify(out)).not.toMatch(/sk_live|4242|"p"|"t"/);
    expect(out.long.length).toBeLessThan(1100);
  });

  it('records only changed fields', () => {
    expect(diffFields({ a: 1, b: 2 }, { a: 1, b: 3 })).toEqual({ before: { b: 2 }, after: { b: 3 } });
  });
});

describe('permissions', () => {
  it('matches the roles seeded by migrations 0007, 0018 and 0023', () => {
    const sql = ['0007_crm_backfill', '0018_marketing_analytics', '0023_marketing_hub'].map((f) => readFileSync(`drizzle/${f}.sql`, 'utf8')).join('\n');
    for (const [role, perms] of Object.entries(SYSTEM_ROLE_PERMISSIONS)) {
      const match = new RegExp(`\\('${role}', '[^']*', true,\\s*'(\\[[^\\]]*\\])'`).exec(sql);
      expect(match, role).not.toBeNull();
      const seeded = new Set<string>(JSON.parse(match![1]));
      // Later migrations add permissions with `permissions || '[...]'`.
      for (const m of sql.matchAll(new RegExp(`"permissions" \\|\\| '(\\[[^\\]]*\\])'::jsonb\\s*WHERE "name" = '${role}'`, 'g'))) for (const p of JSON.parse(m[1])) seeded.add(p);
      expect([...seeded].sort()).toEqual([...perms].sort());
    }
  });

  it('only owners have security permissions; operators are read-only', () => {
    for (const p of ['team.manage', 'audit.read', 'settings.manage'] as const) {
      expect(hasPermission(SYSTEM_ROLE_PERMISSIONS.Owner, p)).toBe(true);
      expect(hasPermission(SYSTEM_ROLE_PERMISSIONS['Studio Manager'], p)).toBe(false);
      expect(hasPermission(SYSTEM_ROLE_PERMISSIONS.Producer, p)).toBe(false);
    }
    const operatorWrites = ALL_PERMISSIONS.filter((p) => !p.endsWith('.read') && hasPermission(SYSTEM_ROLE_PERMISSIONS.Operator, p));
    expect(operatorWrites).toEqual([]);
    expect(hasPermission(SYSTEM_ROLE_PERMISSIONS.Operator, 'purchases.read')).toBe(false);
    expect(hasPermission(SYSTEM_ROLE_PERMISSIONS.Producer, 'bookings.refund')).toBe(false);
    expect(hasPermission(SYSTEM_ROLE_PERMISSIONS['Studio Manager'], 'bookings.refund')).toBe(true);
  });

  it('ignores unknown permission strings', () => {
    expect(normalizePermissions(['bookings.read', 'hack.everything', 7, '*'])).toEqual(['bookings.read', '*']);
  });
});

describe('money', () => {
  it('keeps the catalog prices and tax maths in integer cents', () => {
    expect(computePricing(200, 0.08875)).toMatchObject({ subtotal: 20000, taxAmount: 1775, total: 21775 });
    expect(computePricing(550, 0.08875)).toMatchObject({ subtotal: 55000, taxAmount: 4881, total: 59881 });
    expect(taxCents(25000, 0.08875)).toBe(2219);
    expect(decimalToCents('170.00')).toBe(17000);
    expect(decimalToCents('0.1')).toBe(10);
    expect(formatCents(128000)).toBe('$1,280.00');
    expect(parseMoneyInput('$1,234.5')).toBe(123450);
    expect(parseMoneyInput('12.345')).toBeNull();
  });

  it('order numbers mirror booking ids or are random', () => {
    expect(orderNumberForBooking('ZAY-ABCDEF123456')).toBe('ZO-ABCDEF123456');
    expect(generateOrderNumber()).toMatch(/^ZP-[A-Z2-9]{12}$/);
  });
});

describe('rate limiting', () => {
  it('stores salted hashes, never raw IPs', () => {
    const key = rateLimitKey('create-hold', '203.0.113.9');
    expect(key).toMatch(/^create-hold:[0-9a-f]{32}$/);
    expect(key).not.toContain('203.0.113.9');
    expect(rateLimitKey('create-hold', '203.0.113.10')).not.toBe(key);
  });
});

describe('booking options', () => {
  it('only hourly podcast services can be booked for several hours, up to nine', async () => {
    const { maxUnits, normalizeUnits } = await import('@/lib/bookingOptions');
    const podcast = { category: 'podcast', duration_minutes: 60 };
    expect(maxUnits(podcast)).toBe(9);
    expect(maxUnits({ category: 'photography', duration_minutes: 45 })).toBe(1);
    expect(maxUnits({ category: 'tour', duration_minutes: 15 })).toBe(1);
    expect(normalizeUnits(undefined, podcast)).toBe(1);
    expect(normalizeUnits('9', podcast)).toBe(9);
    expect(normalizeUnits(10, podcast)).toBeNull();
    expect(normalizeUnits(1.5, podcast)).toBeNull();
  });

  it('computes quotes in integer cents', async () => {
    const { computeQuote } = await import('@/lib/bookingOptions');
    const q = computeQuote({
      service: { id: 1, name: 'Podcast Pro', base_price: '200.00', duration_minutes: 60 },
      units: 2,
      addons: [
        { addon: { id: 5, name: 'Teleprompter', price_cents: 3000, unit: 'hour' }, quantity: 1 },
        { addon: { id: 6, name: 'Express Editing', price_cents: 15000, unit: 'session' }, quantity: 1 },
      ],
      taxRate: 0,
    });
    expect(q).toMatchObject({ subtotal: 61000, processingFee: 3050, taxAmount: 0, total: 64050, durationMinutes: 120 });
  });

  it('writes a calendar file with UTC instants and escaped text', async () => {
    const { buildSessionIcs } = await import('@/lib/ics');
    const ics = buildSessionIcs({
      uid: 'ZAY-TEST',
      title: 'Podcast Pro at ZAYRO Studios',
      description: 'Hosted by Ada; bring notes, please',
      location: '40 W 37th St, Suite 603, New York, NY 10018',
      date: '2030-07-15',
      startTime: '14:00',
      endTime: '17:00',
      now: new Date('2030-07-01T00:00:00Z'),
    });
    expect(ics).toContain('DTSTART:20300715T180000Z'); // 2 PM EDT
    expect(ics).toContain('DTEND:20300715T210000Z');
    expect(ics).toContain('LOCATION:40 W 37th St\\, Suite 603\\, New York\\, NY 10018');
    expect(ics).toContain('DESCRIPTION:Hosted by Ada\\; bring notes\\, please');
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });

  it('a tour asks nothing mandatory; staff summaries never list guest emails', async () => {
    const { parseIntake, intakeSummary } = await import('@/lib/bookingOptions');
    expect(parseIntake(undefined, 'tour')).toEqual({ ok: true, intake: {} });
    const rows = intakeSummary({ peopleRecording: 2, guests: ['a@example.com'], recordingType: 'Podcast' });
    expect(JSON.stringify(rows)).not.toContain('a@example.com');
    expect(rows).toContainEqual(['Guests invited', '1']);
  });
});

describe('booking summary emails', () => {
  it('guests can carry names; the summary lists answers, extras and guests, all escaped', async () => {
    const { parseIntake, guestList } = await import('@/lib/bookingOptions');
    const parsed = parseIntake(
      { peopleRecording: 2, peopleOnCamera: 2, recordingType: 'Podcast', editing: 'no', guests: [{ name: 'Sam <b>Lee</b>', email: 'Sam@Example.com' }, 'plain@example.com', { name: 'No Email', email: '' }] },
      'podcast'
    );
    expect(parsed).toMatchObject({ ok: false });
    const ok = parseIntake({ peopleRecording: 2, peopleOnCamera: 2, recordingType: 'Podcast', editing: 'no', guests: [{ name: 'Sam <b>Lee</b>', email: 'Sam@Example.com' }, 'plain@example.com'] }, 'podcast');
    if (!ok.ok) throw new Error(ok.error);
    expect(guestList(ok.intake)).toEqual([
      { email: 'sam@example.com', name: 'Sam <b>Lee</b>' },
      { email: 'plain@example.com', name: '' },
    ]);

    const email = ownerNewBooking({
      bookingId: 'ZAY-ABC',
      firstName: 'Ann',
      lastName: 'Lee',
      email: 'ann@example.com',
      phone: '+1 212 555 0100',
      serviceName: 'Podcast Pro',
      date: '2030-07-15',
      startTime: '17:30',
      endTime: '19:30',
      totalCents: 43552,
      isTour: false,
      address: '40 W 37th St, Suite 603, New York, NY 10018',
      contactEmail: 'hello@zayro.studio',
      source: 'individual',
      summary: {
        orderNumber: 'ZO-ABC',
        headerImage: 'https://zayro.studio/email/garden-lounge.jpg',
        setupName: 'Garden Lounge',
        durationLabel: '2 hours',
        extras: ['Additional Camera (per hour) × 2'],
        people: 2,
        answers: [['What are you recording?', 'Podcast']],
        guests: guestList(ok.intake),
        cta: { label: 'Open in CRM', url: 'https://zayro.studio/admin/sessions/x' },
      },
    });
    for (const expected of ['USD 435.52', 'Garden Lounge', 'Additional Camera (per hour) × 2', '5:30 PM – 7:30 PM ET', 'sam@example.com', 'ZO-ABC', 'Open in CRM']) {
      expect(email.text).toContain(expected);
    }
    expect(email.html).toContain('https://zayro.studio/email/garden-lounge.jpg');
    // The owner can call or write straight from the inbox.
    expect(email.html).toContain('href="tel:+12125550100"');
    expect(email.html).toContain('href="mailto:ann@example.com"');
    expect(email.text).toContain('Phone: +1 212 555 0100');
    expect(email.html).toContain('Sam &lt;b&gt;Lee&lt;/b&gt;');
    expect(email.html).not.toContain('<b>Lee</b>');
  });
});

describe('premium price labels', () => {
  it('hourly with a 2-hour minimum, per episode, and fixed-length sessions', async () => {
    const { priceTerms } = await import('@/lib/catalog');
    const { minUnits, normalizeUnits } = await import('@/lib/bookingOptions');
    const pro = { base_price: '250.00', duration_minutes: 60, category: 'podcast', metadata: { minHours: 2, pricingUnit: 'hour' } };
    expect(priceTerms(pro)).toEqual({ unit: 'hour', suffix: '/ hour', note: '2-hour minimum · $500 minimum booking' });
    expect(minUnits(pro)).toBe(2);
    expect(normalizeUnits(undefined, pro)).toBe(2);
    expect(normalizeUnits(1, pro)).toBeNull();
    expect(normalizeUnits(1, pro, { enforceMinimum: false })).toBe(1);
    const full = { base_price: '550.00', duration_minutes: 120, category: 'podcast', metadata: { pricingUnit: 'episode', includesEditing: true } };
    expect(priceTerms(full)).toEqual({ unit: 'episode', suffix: '/ episode', note: 'Includes up to 2 hours of recording' });
    expect(normalizeUnits(2, full)).toBeNull();
    expect(priceTerms({ base_price: '250.00', duration_minutes: 45, category: 'photography', metadata: {} })).toEqual({ unit: 'session', suffix: '/ 45 min', note: null });
  });
});
