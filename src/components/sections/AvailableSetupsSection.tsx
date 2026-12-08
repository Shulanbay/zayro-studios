import Link from 'next/link';
import Reveal from '@/components/ui/Reveal';
import SetupCard from '@/components/sections/SetupCard';
import { POLICY_COPY } from '@/lib/policies';
import type { PublicSetup } from '@/lib/setupCatalog';

function capacityLabel(capacity: number | null): string | null {
  if (!capacity) return null;
  return capacity <= 2 ? `${capacity} seats` : `Up to ${capacity} seats`;
}

/**
 * The podcast setups, straight from the booking catalog (see
 * lib/setupCatalog.ts). Each card opens the booking flow with that setup
 * preselected. Hidden when no setup is active.
 */
export default function AvailableSetupsSection({ setups }: { setups: PublicSetup[] }) {
  if (setups.length === 0) return null;
  return (
    <section data-analytics-gallery="studio-setups" className="section-padding bg-white" aria-labelledby="available-setups-title">
      <div className="container max-w-6xl">
        <Reveal>
          <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between mb-10 md:mb-14">
            <div>
              <p className="text-sm font-bold uppercase tracking-[0.2em] text-zayro-primary mb-3">Choose your look</p>
              <h2 id="available-setups-title" className="text-[clamp(2.25rem,10.5vw,3rem)] md:text-7xl font-black text-zayro-dark">
                AVAILABLE
                <br />
                SETUPS
              </h2>
            </div>
            <p className="max-w-md text-lg text-zayro-gray">
              {setups.length} camera-ready interiors in one studio room. {POLICY_COPY.setupChange}
            </p>
          </div>
        </Reveal>

        <ul className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {setups.map((setup, index) => {
            const capacity = capacityLabel(setup.capacity);
            return (
              <li key={setup.slug}>
                <Reveal delayMs={index * 70} className="h-full">
                  <SetupCard setup={setup} capacity={capacity} priority={index < 2} />
                </Reveal>
              </li>
            );
          })}
        </ul>

        <Reveal delayMs={160}>
          <div className="mt-10 flex flex-col items-start gap-4 sm:flex-row sm:items-center">
            <Link href="/booking?category=podcast" className="button button-primary">
              Book a Podcast Session
            </Link>
            <Link href="/booking?category=tour" className="button button-secondary">
              See Them on a Free Tour
            </Link>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
