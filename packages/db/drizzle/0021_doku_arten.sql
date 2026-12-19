-- Nur noch zwei Arten: Erster Kontakt und Sitzung (verlauf). Abschluss und Notiz werden Sitzung.
ALTER TABLE "doku_eintraege" ALTER COLUMN "art" SET DATA TYPE text;--> statement-breakpoint
UPDATE "doku_eintraege" SET "art" = 'verlauf' WHERE "art" NOT IN ('erstgespraech', 'verlauf');--> statement-breakpoint
DROP TYPE "public"."eintrag_art";--> statement-breakpoint
CREATE TYPE "public"."eintrag_art" AS ENUM('erstgespraech', 'verlauf');--> statement-breakpoint
ALTER TABLE "doku_eintraege" ALTER COLUMN "art" SET DATA TYPE "public"."eintrag_art" USING "art"::"public"."eintrag_art";