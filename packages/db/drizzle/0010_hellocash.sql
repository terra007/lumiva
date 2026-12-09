CREATE TABLE "hellocash_konten" (
	"praxis_id" uuid PRIMARY KEY NOT NULL,
	"api_token_enc" text NOT NULL,
	"kassier_id" integer,
	"kassier_name" text,
	"steuersatz" integer DEFAULT 0 NOT NULL,
	"testmodus" boolean DEFAULT false NOT NULL,
	"geaendert_am" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hellocash_konten" ADD CONSTRAINT "hellocash_konten_praxis_id_praxen_id_fk" FOREIGN KEY ("praxis_id") REFERENCES "public"."praxen"("id") ON DELETE no action ON UPDATE no action;