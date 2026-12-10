-- A brand-new database never had the three legacy podcast rows that existed
-- before migration tracking began. Seed their current catalog form without
-- changing any existing/CRM-edited service or historical purchase snapshot.
INSERT INTO "services" ("name", "description", "base_price", "duration_minutes", "category", "features", "is_active", "display_order", "badge", "metadata")
SELECT 'Solo Session',
       'A premium single-host recording with cinema-grade video and audio.',
       200, 60, 'podcast',
       '["1 Sony FX30 cinema camera", "1 professional microphone", "Professional studio lighting", "Premium studio setup", "Recording assistance", "RAW video and audio files"]'::jsonb,
       true, 10, NULL, '{"includedCameras": 1, "pricingUnit": "hour"}'::jsonb
WHERE NOT EXISTS (SELECT 1 FROM "services" WHERE "category" = 'podcast' AND "name" IN ('Single Podcaster', 'Solo Session'));--> statement-breakpoint

INSERT INTO "services" ("name", "description", "base_price", "duration_minutes", "category", "features", "is_active", "display_order", "is_featured", "badge", "metadata")
SELECT 'Podcast Pro',
       'Multi-camera podcast production with a dedicated camera and audio operator.',
       250, 60, 'podcast',
       '["3 Sony FX30 cinema cameras", "2 professional microphones", "Professional cinematic lighting", "Dedicated camera/audio operator", "Multi-camera recording", "RAW video and audio files"]'::jsonb,
       true, 20, true, 'Most Popular', '{"includedCameras": 3, "pricingUnit": "hour"}'::jsonb
WHERE NOT EXISTS (SELECT 1 FROM "services" WHERE "category" = 'podcast' AND "name" = 'Podcast Pro');--> statement-breakpoint

INSERT INTO "services" ("name", "description", "base_price", "duration_minutes", "category", "features", "is_active", "display_order", "badge", "metadata")
SELECT 'Full Production',
       'A complete, professionally edited episode — recording, production and post-production.',
       550, 120, 'podcast',
       '["Up to 2 hours of recording", "3 Sony FX30 cinema cameras", "2 professional microphones", "Dedicated production operator", "Professional lighting and audio", "Multi-camera video editing", "Audio enhancement", "Color correction", "1 professionally edited podcast episode", "1 revision round"]'::jsonb,
       true, 30, 'Premium Experience', '{"includedCameras": 3, "pricingUnit": "episode", "includesEditing": true}'::jsonb
WHERE NOT EXISTS (SELECT 1 FROM "services" WHERE "category" = 'podcast' AND "name" IN ('Full Podcast Package', 'Full Production'));--> statement-breakpoint

UPDATE "services" p
   SET "package_base_service_id" = b."id", "updated_at" = now()
  FROM "services" b
 WHERE p."category" = 'package' AND p."package_type" = 'studio_recording'
   AND b."category" = 'podcast' AND b."name" = 'Podcast Pro'
   AND p."package_base_service_id" IS NULL;--> statement-breakpoint

UPDATE "services" p
   SET "package_base_service_id" = b."id", "updated_at" = now()
  FROM "services" b
 WHERE p."category" = 'package' AND p."package_type" = 'full_production'
   AND b."category" = 'podcast' AND b."name" = 'Full Production'
   AND p."package_base_service_id" IS NULL;
