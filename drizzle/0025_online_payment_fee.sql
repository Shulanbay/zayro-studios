ALTER TABLE "purchases" ADD COLUMN IF NOT EXISTS "fee_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "slug" varchar(80);--> statement-breakpoint
