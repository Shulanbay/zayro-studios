-- Real studio photos replace the AI-generated previews of the Sofa Lounge
-- and the Bookshelf Setup.
-- 1) The main image: only rows still pointing at the old file are changed
--    (an image set in the admin since then is kept).
-- 2) A photo gallery (metadata.gallery), added only when the setup has none.
-- Safe to re-run.
UPDATE "setups"
   SET "metadata" = "metadata" || '{"image": "/setups/sofa-lounge-studio.webp"}'::jsonb,
       "updated_at" = now()
 WHERE "slug" = 'sofa-lounge'
   AND "metadata"->>'image' = '/setups/sofa-lounge.webp';--> statement-breakpoint
UPDATE "setups"
   SET "metadata" = "metadata" || jsonb_build_object('gallery', '[
         {"src": "/setups/sofa-lounge-studio.webp", "alt": "Sofa Lounge: a curved cream sofa between two rust velvet armchairs and a round oak table"},
         {"src": "/setups/sofa-lounge/02-left.webp", "alt": "Sofa Lounge from the left, with the olive tree and wall shelves"},
         {"src": "/setups/sofa-lounge/03-right.webp", "alt": "Sofa Lounge from the right, next to the oak bookshelf"},
         {"src": "/setups/sofa-lounge/04-armchairs.webp", "alt": "Two velvet armchairs, the oak coffee table and the sideboard"},
         {"src": "/setups/sofa-lounge/05-sofa.webp", "alt": "The cream bouclé sofa under three framed prints"},
         {"src": "/setups/sofa-lounge/06-prints.webp", "alt": "Framed prints and a brass wall light"},
         {"src": "/setups/sofa-lounge/07-fern.webp", "alt": "A fern beside the cream sofa"}
       ]'::jsonb),
       "updated_at" = now()
 WHERE "slug" = 'sofa-lounge'
   AND NOT ("metadata" ? 'gallery');--> statement-breakpoint
UPDATE "setups"
   SET "metadata" = "metadata" || '{"image": "/setups/bookshelf-studio.webp"}'::jsonb,
       "updated_at" = now()
 WHERE "slug" = 'bookshelf'
   AND "metadata"->>'image' = '/setups/bookshelf.webp';--> statement-breakpoint
UPDATE "setups"
   SET "metadata" = "metadata" || jsonb_build_object('gallery', '[
         {"src": "/setups/bookshelf-studio.webp", "alt": "Bookshelf Setup: two rust velvet armchairs and a round oak table between tall styled bookshelves"},
         {"src": "/setups/bookshelf/02-window-light.webp", "alt": "Bookshelf Setup with window-shaped light on the wall"},
         {"src": "/setups/bookshelf/03-tree-light.webp", "alt": "Bookshelf Setup with a branch-shaped light projection"},
         {"src": "/setups/bookshelf/04-side-view.webp", "alt": "Side view of the armchairs and sideboard, with the Sofa Lounge behind"},
         {"src": "/setups/bookshelf/05-shelves.webp", "alt": "Close-up of the styled shelves: ceramics, books and a mushroom lamp"}
       ]'::jsonb),
       "updated_at" = now()
 WHERE "slug" = 'bookshelf'
   AND NOT ("metadata" ? 'gallery');
