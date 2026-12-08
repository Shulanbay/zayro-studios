'use client';

/**
 * "View photos" button + full-screen photo viewer for a studio setup.
 * Keyboard (← → Esc), swipe on touch screens, thumbnails, focus returns to
 * the button on close. Photos load only when the viewer is opened. The
 * viewer is portalled to <body>, so animated (transformed) cards around the
 * button can't trap it.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Image from 'next/image';
import type { SetupPhoto } from '@/lib/setupGallery';

export default function SetupGallery({ name, photos, className = '', startIndex = 0 }: { name: string; photos: SetupPhoto[]; className?: string; startIndex?: number }) {
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const touchX = useRef<number | null>(null);
  const count = photos.length;

  const go = useCallback((delta: number) => setIndex((i) => (i + delta + count) % count), [count]);
  const close = useCallback(() => {
    setOpen(false);
    trigger.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
    };
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKey);
    closeBtn.current?.focus();
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close, go]);

  if (count === 0) return null;
  const photo = photos[index];

  const viewer = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${name} photos`}
      className="fixed inset-0 z-[100] flex flex-col bg-neutral-950 text-white"
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="flex items-center justify-between gap-4 px-4 py-3 md:px-6">
        <p className="text-sm font-semibold">
          {name} <span className="text-white/60">· {index + 1} / {count}</span>
        </p>
        <button ref={closeBtn} type="button" onClick={close} className="rounded-full p-2 text-white/80 hover:bg-white/10 hover:text-white" aria-label="Close photos">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>

      <div
        className="relative min-h-0 flex-1"
        onTouchStart={(e) => {
          touchX.current = e.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          const start = touchX.current;
          const end = e.changedTouches[0]?.clientX;
          touchX.current = null;
          if (start === null || end === undefined || Math.abs(end - start) < 40) return;
          go(end < start ? 1 : -1);
        }}
      >
        <Image key={photo.src} src={photo.src} alt={photo.alt} fill sizes="100vw" className="object-contain" priority />
        {count > 1 && (
          <>
            <button type="button" onClick={() => go(-1)} className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-black/40 p-3 hover:bg-black/60 md:left-4" aria-label="Previous photo">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M15 18l-6-6 6-6" />
              </svg>
            </button>
            <button type="button" onClick={() => go(1)} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-black/40 p-3 hover:bg-black/60 md:right-4" aria-label="Next photo">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M9 18l6-6-6-6" />
              </svg>
            </button>
          </>
        )}
      </div>

      <p className="px-4 pt-3 text-center text-sm text-white/70 md:px-6">{photo.alt}</p>
      {count > 1 && (
        <ul className="flex justify-start gap-2 overflow-x-auto px-4 py-3 md:justify-center md:px-6" aria-label="All photos">
          {photos.map((p, i) => (
            <li key={p.src} className="shrink-0">
              <button
                type="button"
                onClick={() => setIndex(i)}
                aria-label={`Photo ${i + 1}: ${p.alt}`}
                aria-current={i === index ? 'true' : undefined}
                className={`relative block h-14 w-20 overflow-hidden rounded-md border-2 p-0 ${i === index ? 'border-white' : 'border-transparent opacity-60 hover:opacity-100'}`}
              >
                <Image src={p.src} alt="" fill sizes="80px" className="object-cover" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <>
      <button
        ref={trigger}
        type="button"
        data-analytics-cta="View setup photos"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setIndex(Math.min(Math.max(0, startIndex), count - 1));
          setOpen(true);
        }}
        className={`inline-flex items-center gap-2 rounded-full bg-white/90 px-3 py-1.5 text-xs font-bold text-zayro-dark shadow-sm backdrop-blur-sm transition-colors hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-zayro-primary ${className}`}
        aria-label={`View ${count} photos of the ${name} setup`}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <circle cx="9" cy="10" r="1.6" />
          <path d="M21 16l-5-5-8 8" />
        </svg>
        {count} photos
      </button>
      {open && createPortal(viewer, document.body)}
    </>
  );
}
