import { describe, it, expect } from 'vitest';
import { setupGallery } from './setupGallery';

describe('setup photo gallery', () => {
  it('keeps site photos with their descriptions, in order', () => {
    expect(
      setupGallery({ gallery: [{ src: '/setups/sofa-lounge-studio.webp', alt: 'Front view' }, '/setups/sofa-lounge/02-left.webp'] }, 'Sofa Lounge')
    ).toEqual([
      { src: '/setups/sofa-lounge-studio.webp', alt: 'Front view' },
      { src: '/setups/sofa-lounge/02-left.webp', alt: 'Sofa Lounge' },
    ]);
  });

  it('drops anything that is not a site photo (other hosts, scripts, path tricks)', () => {
    const photos = setupGallery({
      gallery: [
        { src: 'https://evil.example/x.webp', alt: 'x' },
        { src: 'javascript:alert(1)', alt: 'x' },
        { src: '/setups/../admin.webp', alt: 'x' },
        { src: '/uploads/x.webp', alt: 'x' },
        { src: '/setups/x.svg', alt: 'x' },
        42,
        null,
      ],
    });
    expect(photos).toEqual([]);
    expect(setupGallery(null)).toEqual([]);
    expect(setupGallery({ gallery: 'nope' })).toEqual([]);
  });

  it('the migration gives Sofa Lounge 7 and Bookshelf 5 real photos, each starting with its main image, all files present', async () => {
    const { readFileSync } = await import('fs');
    const sql = readFileSync('drizzle/0024_real_setup_photos.sql', 'utf8');
    const galleries = [...sql.matchAll(/jsonb_build_object\('gallery', '(\[[\s\S]*?\])'::jsonb\)[\s\S]*?WHERE "slug" = '([a-z-]+)'/g)].map((m) => ({ slug: m[2], photos: setupGallery({ gallery: JSON.parse(m[1]) }) }));
    expect(galleries.map((g) => [g.slug, g.photos.length])).toEqual([
      ['sofa-lounge', 7],
      ['bookshelf', 5],
    ]);
    expect(galleries[0].photos[0].src).toBe('/setups/sofa-lounge-studio.webp');
    expect(galleries[1].photos[0].src).toBe('/setups/bookshelf-studio.webp');
    for (const g of galleries) for (const p of g.photos) expect(readFileSync(`public${p.src}`).length, p.src).toBeGreaterThan(10_000);
  });
});
