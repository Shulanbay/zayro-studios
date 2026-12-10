-- Analytics: coarse, privacy-safe session context for the Geography and
-- Devices reports, and an archive flag for the UTM link library.
--  - country: ISO 3166-1 alpha-2 from the hosting edge (Vercel geo headers);
--  - region: the ISO 3166-2 subdivision code (e.g. "NY"); no city, no coordinates;
--  - browser / os: the family only ("Instagram app", "iOS"); the User-Agent
--    itself is never stored.
-- Filled for new sessions only; existing rows stay NULL ("Unknown").
-- Additive and idempotent.
ALTER TABLE "analytics_sessions" ADD COLUMN IF NOT EXISTS "country" varchar(2);--> statement-breakpoint
ALTER TABLE "analytics_sessions" ADD COLUMN IF NOT EXISTS "region" varchar(8);--> statement-breakpoint
ALTER TABLE "analytics_sessions" ADD COLUMN IF NOT EXISTS "browser" varchar(40);--> statement-breakpoint
ALTER TABLE "analytics_sessions" ADD COLUMN IF NOT EXISTS "os" varchar(40);--> statement-breakpoint
ALTER TABLE "utm_links" ADD COLUMN IF NOT EXISTS "archived_at" timestamptz;
