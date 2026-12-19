import { type Datenbank, schema } from "@lumiva/db";
import { datenschluesselVerpacken, neuerSchluessel } from "@lumiva/db/crypto";
import { ibanLesbar } from "@lumiva/domain";
import { TRPCError } from "@trpc/server";
import { and, asc, eq, isNull } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { z } from "zod";
import { angemeldet, inhaberIn, inPraxis, oeffentlich, router, therapeutisch } from "../trpc";
import { praxisOrte } from "../werkzeuge";

const praxisDaten = z.object({
  name: z.string().trim().min(2).max(120),
  strasse: z.string().trim().min(3).max(200),
  // Österreichische Postleitzahlen sind vierstellig.
  plz: z
    .string()
    .trim()
    .regex(/^\d{4}$/, "vier Ziffern"),
  ort: z.string().trim().min(2).max(100),
  telefon: z.string().trim().max(40).optional(),
  email: z.email().optional().or(z.literal("")),
  iban: z
    .string()
    .trim()
    .transform((s) => s.replace(/\s/g, "").toUpperCase())
    .pipe(z.string().regex(/^AT\d{18}$|^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/, "IBAN prüfen"))
    .optional()
    .or(z.literal("")),
});

const STANDARD_SITZUNGSARTEN = [
  { name: "Erster Kontakt", dauerMinuten: 50, honorarCent: 9000 },
  { name: "Einzelsitzung", dauerMinuten: 50, honorarCent: 9000 },
  { name: "Doppelsitzung", dauerMinuten: 100, honorarCent: 18000 },
  { name: "Paarsitzung", dauerMinuten: 75, honorarCent: 13000 },
];

const praxisEingabe = praxisDaten.extend({
  berufsbezeichnung: z.string().trim().max(120).optional(),
  behandlungsmethode: z.string().trim().max(120).optional(),
  /** Stempelzeilen zwischen Name und Anschrift, höchstens fünf. */
  stempelName: z.string().trim().max(120).optional(),
  stempel: z
    .string()
    .trim()
    .max(300)
    .refine((t) => t.split("\n").length <= 5, "Der Stempel hat höchstens fünf Zeilen.")
    .optional(),
});

/** Kopf einer PNG-Datei; nur solche Bilder kommen als Unterschrift in die PDF. */
const PNG_KOPF = "iVBORw0KGgo";

/**
 * Eine Praxis lässt sich nur bei der Ersteinrichtung anlegen, solange es auf dem Server noch
 * keine gibt (wie „Konto erstellen“). `offen`: weitere erlaubt, nur für Tests.
 */
export async function praxisAnlegenMoeglich(db: Datenbank, offen = false): Promise<boolean> {
  if (offen) return true;
  const [vorhanden] = await db.select({ id: schema.praxen.id }).from(schema.praxen).limit(1);
  return !vorhanden;
}

export const praxisRouter = router({
  /** Wer bin ich, und habe ich schon eine Praxis? Öffentlich, damit die Oberfläche weiß, was sie zeigen soll. */
  ich: oeffentlich.query(({ ctx }) => ({
    benutzer: ctx.benutzer,
    praxis: ctx.praxis
      ? { id: ctx.praxis.id, name: ctx.praxis.name, rolle: ctx.praxis.rolle }
      : null,
  })),

  /** Ob sich hier eine Praxis anlegen lässt (nur bei der Ersteinrichtung des Servers). */
  anlegenMoeglich: angemeldet.query(({ ctx }) => praxisAnlegenMoeglich(ctx.db, ctx.weiterePraxen)),

  anlegen: angemeldet.input(praxisEingabe).mutation(async ({ ctx, input }) => {
    if (ctx.praxis)
      throw new TRPCError({ code: "CONFLICT", message: "Du hast bereits eine Praxis." });
    if (!(await praxisAnlegenMoeglich(ctx.db, ctx.weiterePraxen))) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Auf diesem Server lassen sich keine weiteren Praxen anlegen.",
      });
    }
    const id = crypto.randomUUID();
    await ctx.db.transaction(async (tx) => {
      await tx.insert(schema.praxen).values({
        id,
        name: input.name,
        strasse: input.strasse,
        plz: input.plz,
        ort: input.ort,
        telefon: input.telefon || null,
        email: input.email || null,
        iban: input.iban || null,
        datenschluesselEnc: datenschluesselVerpacken(neuerSchluessel(), ctx.hauptschluessel, id),
      });
      await tx.insert(schema.mitgliedschaften).values({
        praxisId: id,
        benutzerId: ctx.benutzer.id,
        rolle: "inhaber",
        berufsbezeichnung: input.berufsbezeichnung || null,
      });
      await tx
        .insert(schema.sitzungsarten)
        .values(STANDARD_SITZUNGSARTEN.map((s) => ({ ...s, praxisId: id })));
    });
    return { id };
  }),

  einstellungen: inPraxis.query(async ({ ctx }) => {
    const [praxis] = await ctx.db
      .select()
      .from(schema.praxen)
      .where(eq(schema.praxen.id, ctx.praxis.id));
    const [mitglied] = await ctx.db
      .select({
        berufsbezeichnung: schema.mitgliedschaften.berufsbezeichnung,
        behandlungsmethode: schema.mitgliedschaften.behandlungsmethode,
        stempel: schema.mitgliedschaften.stempel,
        stempelName: schema.mitgliedschaften.stempelName,
        unterschriftId: schema.mitgliedschaften.unterschriftId,
      })
      .from(schema.mitgliedschaften)
      .where(
        and(
          eq(schema.mitgliedschaften.praxisId, ctx.praxis.id),
          eq(schema.mitgliedschaften.benutzerId, ctx.benutzer.id),
        ),
      );
    if (!praxis) throw new TRPCError({ code: "NOT_FOUND" });
    const [unterschrift] = mitglied?.unterschriftId
      ? await ctx.db
          .select({ png: schema.unterschriften.png })
          .from(schema.unterschriften)
          .where(
            and(
              eq(schema.unterschriften.id, mitglied.unterschriftId),
              eq(schema.unterschriften.praxisId, ctx.praxis.id),
            ),
          )
      : [];
    return {
      name: praxis.name,
      strasse: praxis.strasse,
      plz: praxis.plz,
      ort: praxis.ort,
      telefon: praxis.telefon ?? "",
      email: praxis.email ?? "",
      iban: praxis.iban ? ibanLesbar(praxis.iban) : "",
      terminOrte: praxis.terminOrte,
      ortAnschriften: praxis.ortAnschriften,
      berufsbezeichnung: mitglied?.berufsbezeichnung ?? "",
      behandlungsmethode: mitglied?.behandlungsmethode ?? "",
      stempel: mitglied?.stempel ?? "",
      stempelName: mitglied?.stempelName ?? "",
      kontoName: ctx.benutzer.name,
      unterschrift: unterschrift ? `data:image/png;base64,${unterschrift.png}` : null,
      rolle: ctx.praxis.rolle,
    };
  }),

  speichern: inhaberIn.input(praxisEingabe).mutation(async ({ ctx, input }) => {
    await ctx.db
      .update(schema.praxen)
      .set({
        name: input.name,
        strasse: input.strasse,
        plz: input.plz,
        ort: input.ort,
        telefon: input.telefon || null,
        email: input.email || null,
        iban: input.iban || null,
      })
      .where(eq(schema.praxen.id, ctx.praxis.id));
    await ctx.db
      .update(schema.mitgliedschaften)
      .set({
        berufsbezeichnung: input.berufsbezeichnung || null,
        behandlungsmethode: input.behandlungsmethode || null,
        stempel: input.stempel?.replace(/\r/g, "") || null,
        stempelName: input.stempelName || null,
      })
      .where(
        and(
          eq(schema.mitgliedschaften.praxisId, ctx.praxis.id),
          eq(schema.mitgliedschaften.benutzerId, ctx.benutzer.id),
        ),
      );
  }),

  /**
   * Eigene Unterschrift für die Honorarnote, als PNG mit transparentem Hintergrund (Base64). Jede
   * neue Unterschrift ist ein eigener Eintrag; ausgestellte Noten behalten ihre.
   */
  unterschriftSpeichern: therapeutisch
    .input(
      z.object({
        png: z
          .string()
          .max(700_000, "Die Unterschrift ist zu groß.")
          .regex(/^[A-Za-z0-9+/]+=*$/)
          .refine((b) => b.startsWith(PNG_KOPF), "Bitte ein Bild als PNG senden."),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      // Muss sich in die PDF einbetten lassen, sonst ginge später keine Honorarnote mehr auf.
      try {
        await (await PDFDocument.create()).embedPng(Buffer.from(input.png, "base64"));
      } catch {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Das Bild ist kein gültiges PNG." });
      }
      const [neu] = await ctx.db
        .insert(schema.unterschriften)
        .values({ praxisId: ctx.praxis.id, benutzerId: ctx.benutzer.id, png: input.png })
        .returning({ id: schema.unterschriften.id });
      await ctx.db
        .update(schema.mitgliedschaften)
        .set({ unterschriftId: neu?.id ?? null })
        .where(
          and(
            eq(schema.mitgliedschaften.praxisId, ctx.praxis.id),
            eq(schema.mitgliedschaften.benutzerId, ctx.benutzer.id),
          ),
        );
    }),

  /** Keine Unterschrift mehr auf neuen Noten; ausgestellte behalten ihre. */
  unterschriftEntfernen: therapeutisch.mutation(async ({ ctx }) => {
    await ctx.db
      .update(schema.mitgliedschaften)
      .set({ unterschriftId: null })
      .where(
        and(
          eq(schema.mitgliedschaften.praxisId, ctx.praxis.id),
          eq(schema.mitgliedschaften.benutzerId, ctx.benutzer.id),
        ),
      );
  }),

  /** Orte, an denen die Praxis Termine hat, für die Auswahl beim Termin. */
  orte: inPraxis.query(({ ctx }) => praxisOrte(ctx.db, ctx.praxis.id)),

  /**
   * Orte mit Rechnungsadresse. Die Anschrift ist freiwillig; wenn angegeben, dann vollständig,
   * weil sie so auf der Honorarnote steht.
   */
  orteSpeichern: inhaberIn
    .input(
      z.object({
        orte: z
          .array(
            z.object({
              name: z.string().trim().min(1).max(80),
              strasse: z.string().trim().max(200).default(""),
              plz: z.string().trim().max(10).default(""),
              ort: z.string().trim().max(100).default(""),
            }),
          )
          .max(10),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const namen = new Set<string>();
      const anschriften: Record<string, { strasse: string; plz: string; ort: string }> = {};
      for (const o of input.orte) {
        if (namen.has(o.name)) continue;
        namen.add(o.name);
        const teile = [o.strasse, o.plz, o.ort];
        if (teile.every((t) => !t)) continue;
        if (teile.some((t) => !t))
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Bitte die Anschrift für „${o.name}“ vollständig angeben (Straße, PLZ, Ort) oder ganz leer lassen.`,
          });
        // Österreichische Postleitzahlen sind vierstellig.
        if (!/^\d{4}$/.test(o.plz))
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Die PLZ für „${o.name}“ hat vier Ziffern.`,
          });
        anschriften[o.name] = { strasse: o.strasse, plz: o.plz, ort: o.ort };
      }
      await ctx.db
        .update(schema.praxen)
        .set({ terminOrte: [...namen], ortAnschriften: anschriften })
        .where(eq(schema.praxen.id, ctx.praxis.id));
    }),

  sitzungsarten: inPraxis.query(({ ctx }) =>
    ctx.db
      .select()
      .from(schema.sitzungsarten)
      .where(
        and(
          eq(schema.sitzungsarten.praxisId, ctx.praxis.id),
          isNull(schema.sitzungsarten.geloeschtAm),
        ),
      )
      .orderBy(asc(schema.sitzungsarten.name)),
  ),

  /**
   * Sitzungsart löschen. Nie verwendet: ganz weg. Sonst bleibt sie für die Namen bestehender
   * Termine und Honorarnoten, erscheint aber nirgends mehr zur Auswahl.
   */
  sitzungsartLoeschen: inhaberIn
    .input(z.object({ id: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      const art = and(
        eq(schema.sitzungsarten.id, input.id),
        eq(schema.sitzungsarten.praxisId, ctx.praxis.id),
      );
      const [verwendet] = await ctx.db
        .select({ id: schema.termine.id })
        .from(schema.termine)
        .where(
          and(
            eq(schema.termine.praxisId, ctx.praxis.id),
            eq(schema.termine.sitzungsartId, input.id),
          ),
        )
        .limit(1);
      if (verwendet)
        await ctx.db
          .update(schema.sitzungsarten)
          .set({ aktiv: false, geloeschtAm: new Date() })
          .where(art);
      else await ctx.db.delete(schema.sitzungsarten).where(art);
    }),

  sitzungsartSpeichern: inhaberIn
    .input(
      z.object({
        id: z.uuid().optional(),
        name: z.string().trim().min(2).max(60),
        dauerMinuten: z.number().int().min(10).max(240),
        honorarCent: z.number().int().min(0).max(100_000),
        aktiv: z.boolean().default(true),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { id, ...werte } = input;
      if (id) {
        await ctx.db
          .update(schema.sitzungsarten)
          .set(werte)
          .where(
            and(eq(schema.sitzungsarten.id, id), eq(schema.sitzungsarten.praxisId, ctx.praxis.id)),
          );
      } else {
        await ctx.db.insert(schema.sitzungsarten).values({ ...werte, praxisId: ctx.praxis.id });
      }
    }),
});
