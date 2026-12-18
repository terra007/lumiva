CREATE TABLE "mollie_konten" (
	"praxis_id" uuid PRIMARY KEY NOT NULL,
	"api_key_enc" text NOT NULL,
	"terminal_id" text,
	"terminal_name" text,
	"geaendert_am" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "zahlungen" ADD COLUMN "mollie_id" text;--> statement-breakpoint
ALTER TABLE "mollie_konten" ADD CONSTRAINT "mollie_konten_praxis_id_praxen_id_fk" FOREIGN KEY ("praxis_id") REFERENCES "public"."praxen"("id") ON DELETE no action ON UPDATE no action;