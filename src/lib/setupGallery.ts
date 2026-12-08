/**
 * Photo gallery of a studio setup, stored in setups.metadata.gallery as
 * [{ "src": "/setups/…", "alt": "…" }, …]. Pure (no database), so the API,
 * the server-rendered pages and the booking flow read it the same way.
 * Only site files are accepted; anything else is dropped.
 */
export interface SetupPhoto {
  src: string;
  alt: string;
}

const SITE_IMAGE = /^\/setups\/[\w\-./]+\.(webp|jpe?g|png|avif)$/i;

export function setupGallery(metadata: unknown, fallbackAlt = 'Studio setup'): SetupPhoto[] {
  const raw = (metadata as { gallery?: unknown } | null)?.gallery;
  if (!Array.isArray(raw)) return [];
  const out: SetupPhoto[] = [];
  for (const item of raw.slice(0, 24)) {
    const src = typeof item === 'string' ? item : (item as { src?: unknown })?.src;
    const alt = typeof item === 'object' && item ? (item as { alt?: unknown }).alt : undefined;
    if (typeof src !== 'string' || !SITE_IMAGE.test(src) || src.includes('..')) continue;
    out.push({ src, alt: typeof alt === 'string' && alt.trim() ? alt.trim().slice(0, 200) : fallbackAlt });
  }
  return out;
}
