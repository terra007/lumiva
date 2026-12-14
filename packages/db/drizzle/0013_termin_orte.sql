ALTER TABLE "praxen" ADD COLUMN "termin_orte" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "termine" ADD COLUMN "ort" text;