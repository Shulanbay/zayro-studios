'use client';

/**
 * Photo slider for a setup card: ‹ › buttons (on hover on desktop, always on
 * touch screens), dots, swipe, and the "N photos" full-screen viewer opening
 * at the current photo. The card itself (a link or a button) is rendered by
 * the caller through `children(media)`; the controls sit on top of it as
 * siblings, never inside it (no buttons inside a link or a button), so a
 * click on the photo still does what the card does.
 *
 * Only the current photo loads at first; the neighbours are fetched once the
 * visitor hovers, focuses or swipes the card.
 */
import { useCallback, useRef, useState, type ReactNode } from 'react';
import Image from 'next/image';
import type { SetupPhoto } from '@/lib/setupGallery';
import SetupGallery from './SetupGallery';

export default function SetupSlides({
  name,
  photos,
  aspectClass,
  sizes,
  priority = false,
  imageClassName = '',
  className = '',
  galleryButtonClassName = 'right-4 top-4',
  children,
}: {
  name: string;
  photos: SetupPhoto[];
  /** Same aspect class as the card's image box, so the controls cover exactly the photo. */
  aspectClass: string;
  sizes: string;
  priority?: boolean;
  imageClassName?: string;
  /** Classes for the wrapper (e.g. the hover lift, so badges and card move together). */
  className?: string;
  galleryButtonClassName?: string;
  children: (media: ReactNode) => ReactNode;
}) {
  const count = photos.length;
  const [index, setIndex] = useState(0);
  const [loaded, setLoaded] = useState<Set<number>>(() => new Set([0]));
  const touch = useRef<{ x: number; y: number } | null>(null);
  const swipedAt = useRef(0);

  const warm = useCallback(
    (around: number) => {
      if (count < 2) return;
      setLoaded((prev) => {
        const next = new Set(prev);
        next.add(around);
        next.add((around + 1) % count);
        next.add((around - 1 + count) % count);
        return next.size === prev.size ? prev : next;
      });
    },
    [count]
  );

  const show = useCallback(
    (i: number) => {
      const target = ((i % count) + count) % count;
      setIndex(target);
      warm(target);
    },
    [count, warm]
  );

  const media = (
    <>
      {photos.map((p, i) =>
        loaded.has(i) ? (
          <Image
            key={p.src}
            src={p.src}
            alt={i === index ? p.alt : ''}
            aria-hidden={i === index ? undefined : true}
            fill
            sizes={sizes}
            priority={priority && i === 0}
            className={`object-cover transition-opacity duration-300 motion-reduce:transition-none ${i === index ? 'opacity-100' : 'opacity-0'} ${imageClassName}`}
          />
        ) : null
      )}
    </>
  );

  if (count < 2) return <div className={`relative ${className}`}>{children(media)}</div>;

  const arrow = 'pointer-events-auto absolute top-1/2 -translate-y-1/2 flex h-9 w-9 p-0 items-center justify-center rounded-full bg-white/90 text-zayro-dark shadow-sm backdrop-blur-sm transition-opacity hover:bg-white focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-zayro-primary md:opacity-0 md:group-hover/slides:opacity-100';

  return (
    <div
      className={`group/slides relative ${className}`}
      onMouseEnter={() => warm(index)}
      onFocus={() => warm(index)}
      onTouchStart={(e) => {
        const t = e.touches[0];
        touch.current = t ? { x: t.clientX, y: t.clientY } : null;
        warm(index);
      }}
      onTouchEnd={(e) => {
        const start = touch.current;
        const t = e.changedTouches[0];
        touch.current = null;
        if (!start || !t) return;
        const dx = t.clientX - start.x;
        const dy = t.clientY - start.y;
        if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy)) return;
        swipedAt.current = Date.now();
        show(index + (dx < 0 ? 1 : -1));
      }}
      onClickCapture={(e) => {
        // The tap that ends a swipe must not open the card.
        if (Date.now() - swipedAt.current < 500) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      {children(media)}

      <div className={`pointer-events-none absolute inset-x-0 top-0 z-10 ${aspectClass}`}>
        <div className={`pointer-events-auto absolute ${galleryButtonClassName}`}>
          <SetupGallery name={name} photos={photos} startIndex={index} />
        </div>
        <button type="button" onClick={() => show(index - 1)} className={`${arrow} left-3`} aria-label={`Previous ${name} photo`}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" aria-hidden="true">
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>
        <button type="button" onClick={() => show(index + 1)} className={`${arrow} right-3`} aria-label={`Next ${name} photo`}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" aria-hidden="true">
            <path d="M9 18l6-6-6-6" />
          </svg>
        </button>
        <div className="pointer-events-auto absolute inset-x-0 bottom-3 flex justify-center gap-1.5">
          {photos.map((p, i) => (
            <button
              key={p.src}
              type="button"
              onClick={() => show(i)}
              aria-label={`Show ${name} photo ${i + 1} of ${count}`}
              aria-current={i === index ? 'true' : undefined}
              className="group/dot flex h-4 w-4 items-center justify-center p-0"
            >
              <span className={`block rounded-full shadow-sm transition-all ${i === index ? 'h-2 w-2 bg-white' : 'h-1.5 w-1.5 bg-white/60 group-hover/dot:bg-white/90'}`} />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
