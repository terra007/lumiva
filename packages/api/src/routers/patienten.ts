import { schema } from "@lumiva/db";
import {
  anschriftText,
  ICD10_KATALOG,
  icd10Liste,
  istGueltigeSvNummer,
  loeschbarAb,
  wienDatum,
  zuschussAntragFaellig,
} from "@lumiva/domain";
import { TRPCError } from "@trpc/server";
import { and, asc, count, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { zuschussantragPdf } from "../pdf";
import { patientenFilter, patientLaden } from "../sichtbarkeit";
import { inPraxis, router, therapeutisch } from "../trpc";
import { dec, decOpt, enc, kontaktLesen, protokollieren, therapeutAngaben } from "../werkzeuge";
import { letzteDiagnose } from "./doku";

export const VERSICHERUNGSTRAEGER = ["oegk", "bvaeb", "svs", "kfa", "privat", "sonstige"] as const;

const kontaktSchema = z.object({
  telefon: z.string().trim().max(40).default(""),
  email: z.string().trim().max(120).default(""),
  strasse: z.string().trim().max(200).default(""),
  plz: z.string().trim().max(10).default(""),
  ort: z.string().trim().max(100).default(""),
});

const stammdaten = z.object({
  vorname: z.string().trim().min(1).max(80),
  nachname: z.string().trim().min(1).max(80),
  geburtsdatum: z.iso.date(),
  svNummer: z
    .string()
    .trim()
    .transform((s) => s.replace(/\s/g, ""))
    .refine(
      (s) => s === "" || istGueltigeSvNummer(s),
      "ungültig. Bitte prüfen: 10 Ziffern, die vierte ist eine Prüfziffer.",
    ),
  versicherungstraeger: z.enum(VERSICHERUNGSTRAEGER),
  kontakt: kontaktSchema,
});

type PatientZeile = typeof schema.patienten.$inferSelect;

function entschluesselt(ctx: { praxis: Parameters<typeof dec>[0] }, p: PatientZeile) {
  const kontaktText = decOpt(ctx.praxis, "patienten.kontakt", p.id, p.kontaktEnc);
  return {
    id: p.id,
    vorname: dec(ctx.praxis, "patienten.vorname", p.id, p.vornameEnc),
    nachname: dec(ctx.praxis, "patienten.nachname", p.id, p.nachnameEnc),
    geburtsdatum: dec(ctx.praxis, "patienten.geburtsdatum", p.id, p.geburtsdatumEnc),
    svNummer: decOpt(ctx.praxis, "patienten.sv_nummer", p.id, p.svNummerEnc) ?? "",
    kontakt: kontaktLesen(kontaktText),
    versicherungstraeger: p.versicherungstraeger,
    status: p.status,
    therapeutId: p.therapeutId,
    zuschussAntragAm: p.zuschussAntragAm,
    behandlungsende: p.behandlungsende,
    loeschbarAb: p.loeschbarAb,
    erstelltAm: p.erstelltAm,
  };
}

export type Patient = ReturnType<typeof entschluesselt>;

function verschluesselteFelder(
  ctx: { praxis: Parameters<typeof enc>[0] },
  id: string,
  d: z.infer<typeof stammdaten>,
) {
  return {
    vornameEnc: enc(ctx.praxis, "patienten.vorname", id, d.vorname),
    nachnameEnc: enc(ctx.praxis, "patienten.nachname", id, d.nachname),
    geburtsdatumEnc: enc(ctx.praxis, "patienten.geburtsdatum", id, d.geburtsdatum),
    svNummerEnc: d.svNummer ? enc(ctx.praxis, "patienten.sv_nummer", id, d.svNummer) : null,
    kontaktEnc: enc(ctx.praxis, "patienten.kontakt", id, JSON.stringify(d.kontakt)),
    versicherungstraeger: d.versicherungstraeger,
  };
}

/** Anzahl der stattgefundenen Sitzungen je Patient (für die Erinnerung an den Zuschussantrag). */
export async function sitzungenGezaehlt(
  db: Parameters<typeof patientLaden>[0]["db"],
  praxisId: string,
  patientIds: string[],
): Promise<Map<string, number>> {
  if (patientIds.length === 0) return new Map();
  const zeilen = await db
    .select({ patientId: schema.termine.patientId, anzahl: count() })
    .from(schema.termine)
    .where(
      and(
        eq(schema.termine.praxisId, praxisId),
        inArray(schema.termine.patientId, patientIds),
        eq(schema.termine.status, "erledigt"),
      ),
    )
    .groupBy(schema.termine.patientId);
  return new Map(zeilen.map((z) => [z.patientId, z.anzahl]));
}

/** Sitzungszahl und ob an den Antrag auf Zuschuss erinnert wird (nicht nach Therapieende). */
function mitSitzungen(p: Patient, sitzungen: number) {
  return {
    ...p,
    sitzungen,
    zuschussAntragFaellig:
      p.status !== "abgeschlossen" &&
      zuschussAntragFaellig({
        versicherungstraeger: p.versicherungstraeger,
        sitzungen,
        antragGestelltAm: p.zuschussAntragAm,
      }),
  };
}

export const patientenRouter = router({
  liste: inPraxis
    .input(
      z
        .object({ status: z.enum(["aktiv", "pausiert", "abgeschlossen", "alle"]).default("aktiv") })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const status = input?.status ?? "aktiv";
      const zeilen = await ctx.db
        .select()
        .from(schema.patienten)
        .where(
          status === "alle"
            ? patientenFilter(ctx)
            : and(patientenFilter(ctx), eq(schema.patienten.status, status)),
        );
      const patienten = zeilen.map((z) => entschluesselt(ctx, z));
      // Auch die Liste entschlüsselt Stammdaten (Name, SV-Nummer, Anschrift) aller sichtbaren Patienten.
      await protokollieren(ctx, "liste", "patient", null, { status, anzahl: patienten.length });
      const sitzungen = await sitzungenGezaehlt(
        ctx.db,
        ctx.praxis.id,
        patienten.map((p) => p.id),
      );
      return patienten
        .map((p) => mitSitzungen(p, sitzungen.get(p.id) ?? 0))
        .sort((a, b) => a.nachname.localeCompare(b.nachname, "de-AT"));
    }),

  details: inPraxis.input(z.object({ id: z.uuid() })).query(async ({ ctx, input }) => {
    const p = entschluesselt(ctx, await patientLaden(ctx, input.id));
    const anzahl = (await sitzungenGezaehlt(ctx.db, ctx.praxis.id, [p.id])).get(p.id) ?? 0;
    await protokollieren(ctx, "gelesen", "patient", p.id);
    return mitSitzungen(p, anzahl);
  }),

  anlegen: therapeutisch.input(stammdaten).mutation(async ({ ctx, input }) => {
    const id = crypto.randomUUID();
    await ctx.db.insert(schema.patienten).values({
      id,
      praxisId: ctx.praxis.id,
      therapeutId: ctx.benutzer.id,
      ...verschluesselteFelder(ctx, id, input),
    });
    await protokollieren(ctx, "angelegt", "patient", id);
    return { id };
  }),

  bearbeiten: therapeutisch
    .input(stammdaten.extend({ id: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      await patientLaden(ctx, input.id);
      await ctx.db
        .update(schema.patienten)
        .set(verschluesselteFelder(ctx, input.id, input))
        .where(eq(schema.patienten.id, input.id));
      await protokollieren(ctx, "geaendert", "patient", input.id);
    }),

  /** Antrag auf Zuschuss Psychotherapie als PDF, vorausgefüllt aus Akte und Praxis. */
  zuschussantragPdf: therapeutisch
    .input(z.object({ id: z.uuid() }))
    .query(async ({ ctx, input }) => {
      const p = entschluesselt(ctx, await patientLaden(ctx, input.id));
      const [[praxis], therapeut, diagnose, sitzungen] = await Promise.all([
        ctx.db.select().from(schema.praxen).where(eq(schema.praxen.id, ctx.praxis.id)),
        therapeutAngaben(ctx.db, ctx.praxis.id, p.therapeutId),
        letzteDiagnose(ctx, p.id),
        ctx.db
          .select({ beginn: schema.termine.beginn, ende: schema.termine.ende })
          .from(schema.termine)
          .where(
            and(
              eq(schema.termine.praxisId, ctx.praxis.id),
              eq(schema.termine.patientId, p.id),
              eq(schema.termine.status, "erledigt"),
            ),
          )
          .orderBy(asc(schema.termine.beginn)),
      ]);
      if (!praxis) throw new TRPCError({ code: "NOT_FOUND" });
      const katalog = new Map(ICD10_KATALOG.map((e) => [e.code, e.text]));
      const bytes = await zuschussantragPdf({
        datum: wienDatum(new Date()),
        praxis: {
          name: praxis.name,
          anschrift: anschriftText(praxis),
          telefon: praxis.telefon,
          email: praxis.email,
        },
        therapeut,
        patient: {
          vorname: p.vorname,
          nachname: p.nachname,
          geburtsdatum: p.geburtsdatum,
          svNummer: p.svNummer || null,
          versicherungstraeger: p.versicherungstraeger,
          anschrift: anschriftText(p.kontakt) || null,
        },
        diagnosen: icd10Liste(diagnose).map((code) => ({ code, text: katalog.get(code) ?? null })),
        sitzungen: sitzungen.map((t) => ({
          datum: wienDatum(t.beginn),
          dauerMinuten: Math.round((t.ende.getTime() - t.beginn.getTime()) / 60_000),
        })),
      });
      await protokollieren(ctx, "pdf", "patient", p.id, { dokument: "zuschussantrag" });
      return {
        dateiname: `Antrag-Zuschuss-${p.nachname}.pdf`,
        base64: Buffer.from(bytes).toString("base64"),
      };
    }),

  /** Antrag auf Zuschuss gestellt (Datum) oder zurückgenommen (null): steuert die Erinnerung. */
  zuschussAntragGestellt: therapeutisch
    .input(z.object({ id: z.uuid(), am: z.iso.date().nullable() }))
    .mutation(async ({ ctx, input }) => {
      await patientLaden(ctx, input.id);
      await ctx.db
        .update(schema.patienten)
        .set({ zuschussAntragAm: input.am })
        .where(eq(schema.patienten.id, input.id));
      await protokollieren(ctx, "geaendert", "patient", input.id, { feld: "zuschussAntrag" });
    }),

  status: therapeutisch
    .input(
      z.object({
        id: z.uuid(),
        status: z.enum(["aktiv", "pausiert", "abgeschlossen"]),
        behandlungsende: z.iso.date().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await patientLaden(ctx, input.id);
      const ende =
        input.status === "abgeschlossen" ? (input.behandlungsende ?? wienDatum(new Date())) : null;
      await ctx.db
        .update(schema.patienten)
        .set({
          status: input.status,
          behandlungsende: ende,
          loeschbarAb: ende ? loeschbarAb(ende) : null,
        })
        .where(eq(schema.patienten.id, input.id));
      await protokollieren(ctx, "status", "patient", input.id, { status: input.status });
    }),
});
