'use client';

/**
 * A homepage setup card: photo slider on top, the card links to booking
 * with that setup preselected. The hover lift is on the wrapper, so the
 * badges, slider controls and the card move together.
 */
import Link from 'next/link';
import type { PublicSetup } from '@/lib/setupCatalog';
import SetupSlides from './SetupSlides';

export default function SetupCard({ setup, capacity, priority }: { setup: PublicSetup; capacity: string | null; priority: boolean }) {
  const fallbackAlt = `${setup.name} podcast studio setup at ZAYRO Studios`;
  const photos = setup.gallery.length > 1 ? setup.gallery : setup.image ? [{ src: setup.image, alt: fallbackAlt }] : [];

  return (
    <SetupSlides
      name={setup.name}
      photos={photos}
      aspectClass="aspect-[16/10]"
      sizes="(min-width: 768px) 50vw, 100vw"
      priority={priority}
      imageClassName="transition-transform duration-500 group-hover/card:scale-[1.025] motion-reduce:transition-none"
      className="group/card h-full transition-transform duration-300 hover:-translate-y-1 motion-reduce:transition-none motion-reduce:hover:translate-y-0"
    >
      {(media) => (
        <Link
          href={setup.bookingHref}
          aria-label={`Book the ${setup.name} podcast setup`}
          className="block h-full overflow-hidden rounded-xl-plus border border-zayro-border bg-white shadow-soft transition-[border-color,box-shadow] duration-300 group-hover/card:border-zayro-primary group-hover/card:shadow-lift"
        >
          {photos.length > 0 && (
            <div className="relative aspect-[16/10] overflow-hidden bg-zayro-bg">
              {media}
              {capacity && <span className="absolute left-4 top-4 z-10 rounded-full bg-white/90 px-3 py-1.5 text-xs font-bold text-zayro-dark shadow-sm backdrop-blur-sm">{capacity}</span>}
            </div>
          )}
          <div className="flex items-end justify-between gap-5 p-5 md:p-6">
            <div>
              <h3 className="text-2xl font-black text-zayro-dark mb-2">{setup.name}</h3>
              {setup.description && <p className="text-sm text-zayro-gray leading-relaxed">{setup.description}</p>}
            </div>
            <span className="shrink-0 text-2xl text-zayro-primary transition-transform group-hover/card:translate-x-1" aria-hidden="true">
              →
            </span>
          </div>
        </Link>
      )}
    </SetupSlides>
  );
}
