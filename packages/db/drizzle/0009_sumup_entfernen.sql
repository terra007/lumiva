ALTER TYPE "public"."zahlung_art" ADD VALUE 'kasse';--> statement-breakpoint
ALTER TYPE "public"."zahlung_status" ADD VALUE 'storniert';--> statement-breakpoint
DROP TABLE "sumup_konten" CASCADE;--> statement-breakpoint
ALTER TABLE "zahlungen" ADD COLUMN "zahlungsart" text;--> statement-breakpoint
ALTER TABLE "zahlungen" ADD COLUMN "beleg_id" integer;--> statement-breakpoint
ALTER TABLE "zahlungen" ADD COLUMN "beleg_nummer" text;--> statement-breakpoint
ALTER TABLE "zahlungen" ADD COLUMN "beleg_link" text;