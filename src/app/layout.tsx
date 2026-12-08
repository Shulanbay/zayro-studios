import type { Metadata } from 'next';
import './globals.css';
import Header from '@/components/layout/Header';
import Footer from '@/components/layout/Footer';
import SiteChrome from '@/components/layout/SiteChrome';
import JsonLd from '@/components/seo/JsonLd';
import { BUSINESS_EMAIL, BUSINESS_NAME, BUSINESS_PHONE } from '@/lib/constants';
import AnalyticsHead from '@/components/analytics/AnalyticsHead';
import AnalyticsProvider from '@/components/analytics/AnalyticsProvider';
import { publicAnalyticsConfig } from '@/lib/analytics/server/config';
import CustomCode from '@/components/marketing/CustomCode';
import { getMarketingSettings, verificationTags } from '@/lib/marketing/settings';

const baseMetadata: Metadata = {
  title: 'ZAYRO Studios | Premium Podcast & Video Studio in NYC',
  description:
    'Premium podcast recording and cinematic video production in Midtown Manhattan. Designed for founders, executives, entrepreneurs, and creators who expect exceptional quality.',
  metadataBase: new URL('https://zayro.studio'),
  openGraph: {
    title: 'ZAYRO Studios | Podcast & Video Studio NYC',
    description: 'Premium podcast recording and cinematic video production in Midtown Manhattan. Designed for founders, executives, entrepreneurs, and creators who expect exceptional quality.',
    url: '/',
    siteName: 'ZAYRO Studios',
    type: 'website',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'ZAYRO Studios | Podcast & Video Studio NYC',
    description: 'Premium podcast recording and cinematic video production in Midtown Manhattan. Designed for founders, executives, entrepreneurs, and creators who expect exceptional quality.',
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
};

/** Site verification tags (Meta, Pinterest, Google…) from Admin → Tracking, rendered in <head> so crawlers see them. */
export async function generateMetadata(): Promise<Metadata> {
  const tags = verificationTags(await getMarketingSettings());
  if (tags.length === 0) return baseMetadata;
  const other: Record<string, string[]> = {};
  for (const t of tags) (other[t.name] ??= []).push(t.content);
  return { ...baseMetadata, verification: { other } };
}

const localBusinessJsonLd = {
  '@context': 'https://schema.org',
  '@type': ['LocalBusiness', 'ProfessionalService'],
  '@id': 'https://zayro.studio/#business',
  name: BUSINESS_NAME,
  url: 'https://zayro.studio',
  description: 'Premium podcast recording and cinematic video production studio in Midtown Manhattan, New York City.',
  email: BUSINESS_EMAIL,
  ...(BUSINESS_PHONE ? { telephone: BUSINESS_PHONE } : {}),
  priceRange: '$$$',
  image: [
    'https://zayro.studio/setups/sofa-lounge-studio.webp',
    'https://zayro.studio/setups/conversation-corner.webp',
    'https://zayro.studio/setups/conference-table.webp',
    'https://zayro.studio/setups/bookshelf-studio.webp',
  ],
  address: {
    '@type': 'PostalAddress',
    streetAddress: '40 W 37th St, Suite 603',
    addressLocality: 'New York',
    addressRegion: 'NY',
    postalCode: '10018',
    addressCountry: 'US',
  },
  areaServed: [
    { '@type': 'City', name: 'New York City' },
    { '@type': 'AdministrativeArea', name: 'Manhattan' },
  ],
  hasOfferCatalog: {
    '@type': 'OfferCatalog',
    name: 'Studio Services',
    itemListElement: [
      { '@type': 'OfferCatalog', name: 'Podcast Recording' },
      { '@type': 'OfferCatalog', name: 'Video Recording and Filming' },
      { '@type': 'OfferCatalog', name: 'Studio Photography' },
      { '@type': 'OfferCatalog', name: 'Live Streaming' },
    ],
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Public IDs only (container / measurement / pixel IDs); secrets stay on the server.
  const analytics = publicAnalyticsConfig();

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        {/* Consent Mode v2 defaults must run before any tag. */}
        <AnalyticsHead config={analytics} />
        <JsonLd data={localBusinessJsonLd} />
      </head>
      <body className="bg-zayro-bg text-zayro-dark">
        <a href="#main-content" className="skip-link">
          Skip to content
        </a>
        <SiteChrome>
          <Header />
        </SiteChrome>
        <main id="main-content" className="min-h-screen">
          {children}
        </main>
        <SiteChrome>
          <Footer />
        </SiteChrome>

        <AnalyticsProvider config={analytics} />
        <CustomCode />
      </body>
    </html>
  );
}
