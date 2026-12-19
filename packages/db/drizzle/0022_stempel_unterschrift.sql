CREATE TABLE "unterschriften" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"praxis_id" uuid NOT NULL,
	"benutzer_id" text NOT NULL,
	"png" text NOT NULL,
	"erstellt_am" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mitgliedschaften" ADD COLUMN "stempel" text;--> statement-breakpoint
ALTER TABLE "mitgliedschaften" ADD COLUMN "unterschrift_id" uuid;--> statement-breakpoint
ALTER TABLE "unterschriften" ADD CONSTRAINT "unterschriften_praxis_id_praxen_id_fk" FOREIGN KEY ("praxis_id") REFERENCES "public"."praxen"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "unterschriften_praxis_id_benutzer_id_index" ON "unterschriften" USING btree ("praxis_id","benutzer_id");