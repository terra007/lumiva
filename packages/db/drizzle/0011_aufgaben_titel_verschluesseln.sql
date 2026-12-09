ALTER TABLE "aufgaben" ALTER COLUMN "titel" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "aufgaben" ADD COLUMN "titel_enc" text;