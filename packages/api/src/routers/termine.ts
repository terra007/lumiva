import { schema } from "@lumiva/db";
import {
  formatHonorarnoteNummer,
  kassierbar,
  SERIE_MAX_TERMINE,
  serienTage,
  terminBetragCent,
  ueberschneidungen,
  wienDatum,
  wienZeit,
  wienZuDate,
  type Zeitraum,
} from "@lumiva/domain";
import { TRPCError } from "@trpc/server";
import { and, asc, eq, gt, gte, inArray, isNull, lt, ne, notExists } from "drizzle-orm";
import { z } from "zod";
import { patientenFilter, patientLaden } from "../sichtbarkeit";
import { inPraxis, router } from "../trpc";
import { patientName, praxisOrte, protokollieren } from "../werkzeuge";
import {
  bezahlteSitzungen,
  geparkteZahlungen,
  KARTE_OFFEN,
  offenJeNote,
  termineAufNote,
} from "../zahlungen";

const MINUTE = 60_000;

/** Termine im Zeitraum, mit Namen der Patienten. Sichtbarkeit wie bei den Patienten. */
export async function termineImZeitraum(
  ctx: Parameters<typeof patientLaden>[0],
  von: Date,
  bis: Date,
  patientId?: string,
) {
  const zeilen = await ctx.db
    .select({
      termin: schema.termine,
      vornameEnc: schema.patienten.vornameEnc,
      nachnameEnc: schema.patienten.nachnameEnc,
      sitzungsart: schema.sitzungsarten.name,
    })
    .from(schema.termine)
    .innerJoin(schema.patienten, eq(schema.patienten.id, schema.termine.patientId))
    .leftJoin(schema.sitzungsarten, eq(schema.sitzungsarten.id, schema.termine.sitzungsartId))
    .where(
      and(
        patientenFilter(ctx),
        gte(schema.termine.beginn, von),
        lt(schema.termine.beginn, bis),
        patientId ? eq(schema.termine.patientId, patientId) : undefined,
      ),
    )
    .orderBy(asc(schema.termine.beginn));
  const ids = zeilen.map((z) => z.termin.id);
  const [bezahlt, aufNote, geparkt] = await Promise.all([
    bezahlteSitzungen(ctx.db, ctx.praxis.id, ids),
    termineAufNote(ctx.db, ctx.praxis.id, ids),
    geparkteZahlungen(ctx.db, ctx.praxis.id, { terminIds: ids }),
  ]);
  const geparktJeTermin = new Map(geparkt.map((z) => [z.terminId, z.id]));
  // Honorarnoten der Termine: Nummer zum Anzeigen, offener Rest zum Kassieren über die Note.
  const notenIds = [...new Set(aufNote.values())];
  const noten =
    notenIds.length === 0
      ? []
      : await ctx.db
          .select({
            id: schema.honorarnoten.id,
            jahr: schema.honorarnoten.jahr,
            laufendeNummer: schema.honorarnoten.laufendeNummer,
            summeCent: schema.honorarnoten.summeCent,
            bezahltAm: schema.honorarnoten.bezahltAm,
          })
          .from(schema.honorarnoten)
          .where(
            and(
              eq(schema.honorarnoten.praxisId, ctx.praxis.id),
              inArray(schema.honorarnoten.id, notenIds),
            ),
          );
  const offenJe = await offenJeNote(
    ctx.db,
    ctx.praxis.id,
    noten.filter((n) => !n.bezahltAm),
  );
  const notenJeId = new Map(
    noten.map((n) => [
      n.id,
      {
        id: n.id,
        nummer: formatHonorarnoteNummer(n.jahr, n.laufendeNummer),
        offenCent: offenJe.get(n.id) ?? 0,
      },
    ]),
  );
  const jetzt = new Date();
  return zeilen.map(({ termin, vornameEnc, nachnameEnc, sitzungsart }) => {
    const bezahltAm = bezahlt.get(termin.id)?.am ?? null;
    return {
      ...termin,
      /** Kassiert (Wiener Datum), etwa gleich nach der Sitzung. */
      bezahltAm,
      /** Was sich jetzt kassieren lässt (Betrag, vorher erledigt vermerken). */
      kassieren: kassierbar(
        { ...termin, bezahlt: bezahltAm !== null, abgerechnet: aufNote.has(termin.id) },
        jetzt,
      ),
      /** Zahlung, deren Beleg für Tap to Pay in helloCash geparkt ist und noch offen. */
      geparkt: geparktJeTermin.get(termin.id) ?? null,
      /** Honorarnote, auf der der Termin steht (nicht storniert). */
      honorarnote: notenJeId.get(aufNote.get(termin.id) ?? "") ?? null,
      /** Für diesen Termin lässt sich jetzt eine Honorarnote ausstellen (eine je Sitzung). */
      abrechenbar:
        (termin.status === "erledigt" || termin.status === "nicht_erschienen") &&
        terminBetragCent(termin) > 0 &&
        !aufNote.has(termin.id),
      sitzungsart: sitzungsart ?? "Sitzung",
      patientName: patientName(ctx.praxis, termin.patientId, vornameEnc, nachnameEnc),
    };
  });
}

async function terminLaden(ctx: Parameters<typeof patientLaden>[0], id: string) {
  const [t] = await ctx.db
    .select({ termin: schema.termine })
    .from(schema.termine)
    .innerJoin(schema.patienten, eq(schema.patienten.id, schema.termine.patientId))
    .where(and(patientenFilter(ctx), eq(schema.termine.id, id)));
  if (!t) throw new TRPCError({ code: "NOT_FOUND", message: "Termin nicht gefunden." });
  return t.termin;
}

/**
 * Termine desselben Therapeuten, die sich mit den geplanten Zeiten überschneiden. Abgesagte zählen
 * nicht. Liefert nur Zeiten, keine Namen: Die Warnung darf nichts über andere Patienten verraten.
 */
async function ueberschneidendeTermine(
  ctx: Parameters<typeof patientLaden>[0],
  therapeutId: string,
  geplant: Zeitraum[],
  ohneTerminId?: string,
) {
  const von = new Date(Math.min(...geplant.map((g) => g.beginn.getTime())));
  const bis = new Date(Math.max(...geplant.map((g) => g.ende.getTime())));
  const bestehend = await ctx.db
    .select({ beginn: schema.termine.beginn, ende: schema.termine.ende })
    .from(schema.termine)
    .where(
      and(
        eq(schema.termine.praxisId, ctx.praxis.id),
        eq(schema.termine.therapeutId, therapeutId),
        ne(schema.termine.status, "abgesagt"),
        lt(schema.termine.beginn, bis),
        gt(schema.termine.ende, von),
        ohneTerminId ? ne(schema.termine.id, ohneTerminId) : undefined,
      ),
    );
  return ueberschneidungen(geplant, bestehend);
}

/**
 * Ort eines Termins: einer der Orte der Praxis. Hat die Praxis Orte, ist er Pflicht;
 * ohne Orte bleibt er leer.
 */
async function ortPruefen(ctx: Parameters<typeof patientLaden>[0], ort: string | null | undefined) {
  const orte = await praxisOrte(ctx.db, ctx.praxis.id);
  if (!ort) {
    if (orte.length === 0) return null;
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Bitte wähle, wo die Sitzung stattfindet.",
    });
  }
  if (!orte.includes(ort)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Diesen Ort gibt es in der Praxis nicht.",
    });
  }
  return ort;
}

const ortEingabe = z.string().trim().max(80).nullish();

async function istAbgerechnet(ctx: Parameters<typeof patientLaden>[0], terminId: string) {
  return (await termineAufNote(ctx.db, ctx.praxis.id, [terminId])).size > 0;
}

export const termineRouter = router({
  zeitraum: inPraxis
    .input(z.object({ von: z.date(), bis: z.date(), patientId: z.uuid().optional() }))
    .query(async ({ ctx, input }) => {
      // Für eine einzelne Person darf es ein Jahr sein, für den ganzen Kalender höchstens zwei Monate.
      const tage = input.patientId ? 400 : 62;
      if (input.bis.getTime() - input.von.getTime() > tage * 24 * 60 * MINUTE) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Der Zeitraum ist zu lang." });
      }
      const termine = await termineImZeitraum(ctx, input.von, input.bis, input.patientId);
      await protokollieren(
        ctx,
        "liste",
        input.patientId ? "patient" : "termin",
        input.patientId ?? null,
        { anzahl: termine.length },
      );
      return termine;
    }),

  anlegen: inPraxis
    .input(
      z.object({
        patientId: z.uuid(),
        sitzungsartId: z.uuid(),
        beginn: z.date(),
        /** 1 = Einzeltermin, sonst Serie mit so vielen Terminen (ohne `bis`). */
        anzahl: z.number().int().min(1).max(SERIE_MAX_TERMINE).default(1),
        /** Serie: alle so viele Wochen. */
        abstandWochen: z.number().int().min(1).max(4).default(1),
        /** Serie bis einschließlich zu diesem Tag statt nach `anzahl` Terminen. */
        bis: z.iso.date().optional(),
        /** Serie: Feiertage und eigene Abwesenheiten des Therapeuten auslassen. */
        auslassen: z.boolean().default(true),
        ort: ortEingabe,
        /** Vorher auf Überschneidungen prüfen und dann nichts anlegen, sondern sie melden. */
        pruefen: z.boolean().default(false),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const patient = await patientLaden(ctx, input.patientId);
      const [[art], ort] = await Promise.all([
        ctx.db
          .select()
          .from(schema.sitzungsarten)
          .where(
            and(
              eq(schema.sitzungsarten.id, input.sitzungsartId),
              eq(schema.sitzungsarten.praxisId, ctx.praxis.id),
              isNull(schema.sitzungsarten.geloeschtAm),
            ),
          ),
        ortPruefen(ctx, input.ort),
      ]);
      if (!art) throw new TRPCError({ code: "NOT_FOUND", message: "Sitzungsart nicht gefunden." });
      // Nach Wiener Kalender, damit die Uhrzeit über die Zeitumstellung gleich bleibt.
      const startDatum = wienDatum(input.beginn);
      const startZeit = wienZeit(input.beginn);
      const ende = input.bis ? { bis: input.bis } : { anzahl: input.anzahl };
      if (input.bis && input.bis < startDatum)
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Das Enddatum liegt vor dem ersten Termin.",
        });
      const serie = input.bis !== undefined || input.anzahl > 1;
      const abwesenheiten =
        serie && input.auslassen
          ? (
              await ctx.db
                .select({ von: schema.abwesenheiten.von, bis: schema.abwesenheiten.bis })
                .from(schema.abwesenheiten)
                .where(
                  and(
                    eq(schema.abwesenheiten.praxisId, ctx.praxis.id),
                    eq(schema.abwesenheiten.benutzerId, patient.therapeutId),
                    gte(schema.abwesenheiten.bis, startDatum),
                  ),
                )
            ).map((a) => ({ ...a, grund: "Abwesenheit" }))
          : [];
      const { tage, ausgelassen } = serie
        ? serienTage({
            start: startDatum,
            abstandWochen: input.abstandWochen,
            ende,
            auslassen: input.auslassen,
            abwesenheiten,
          })
        : { tage: [startDatum], ausgelassen: [] };
      const serieId = tage.length > 1 ? crypto.randomUUID() : null;
      const werte = tage.map((tag) => {
        const beginn = wienZuDate(tag, startZeit);
        return {
          praxisId: ctx.praxis.id,
          patientId: patient.id,
          therapeutId: patient.therapeutId,
          sitzungsartId: art.id,
          beginn,
          ende: new Date(beginn.getTime() + art.dauerMinuten * MINUTE),
          honorarCent: art.honorarCent,
          serieId,
          ort,
        };
      });
      if (input.pruefen) {
        const ueberschneidungen = await ueberschneidendeTermine(ctx, patient.therapeutId, werte);
        if (ueberschneidungen.length > 0) return { anzahl: 0, ueberschneidungen, ausgelassen };
      }
      const angelegt = await ctx.db
        .insert(schema.termine)
        .values(werte)
        .returning({ id: schema.termine.id });
      await protokollieren(ctx, "angelegt", "termin", angelegt[0]?.id ?? null, {
        anzahl: angelegt.length,
      });
      return { anzahl: angelegt.length, ueberschneidungen: [], ausgelassen };
    }),

  status: inPraxis
    .input(
      z.object({
        id: z.uuid(),
        status: z.enum(["geplant", "erledigt", "abgesagt", "nicht_erschienen"]),
        ausfallhonorarCent: z.number().int().min(0).max(100_000).nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const termin = await terminLaden(ctx, input.id);
      const [aufNote, bezahlt] = await Promise.all([
        istAbgerechnet(ctx, termin.id),
        bezahlteSitzungen(ctx.db, ctx.praxis.id, [termin.id]),
      ]);
      if (aufNote) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "Der Termin steht schon auf einer Honorarnote.",
        });
      }
      if (bezahlt.size > 0) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "Die Sitzung ist schon bezahlt.",
        });
      }
      // Liegt der Beleg für Tap to Pay in helloCash, könnte er noch kassiert werden.
      if ((await geparkteZahlungen(ctx.db, ctx.praxis.id, { terminIds: [termin.id] })).length > 0)
        throw new TRPCError({
          code: "CONFLICT",
          message: KARTE_OFFEN,
        });
      await ctx.db
        .update(schema.termine)
        .set({
          status: input.status,
          ausfallhonorarCent:
            input.status === "nicht_erschienen" ? (input.ausfallhonorarCent ?? null) : null,
        })
        .where(eq(schema.termine.id, termin.id));
      await protokollieren(ctx, "status", "termin", termin.id, { status: input.status });
    }),

  verschieben: inPraxis
    .input(z.object({ id: z.uuid(), beginn: z.date(), pruefen: z.boolean().default(false) }))
    .mutation(async ({ ctx, input }) => {
      const termin = await terminLaden(ctx, input.id);
      if (termin.status !== "geplant") {
        throw new TRPCError({
          code: "CONFLICT",
          message: "Nur geplante Termine lassen sich verschieben.",
        });
      }
      const neu = {
        beginn: input.beginn,
        ende: new Date(input.beginn.getTime() + termin.ende.getTime() - termin.beginn.getTime()),
      };
      if (input.pruefen) {
        const ueberschneidungen = await ueberschneidendeTermine(
          ctx,
          termin.therapeutId,
          [neu],
          termin.id,
        );
        if (ueberschneidungen.length > 0) return { verschoben: false, ueberschneidungen };
      }
      await ctx.db.update(schema.termine).set(neu).where(eq(schema.termine.id, termin.id));
      await protokollieren(ctx, "verschoben", "termin", termin.id);
      return { verschoben: true, ueberschneidungen: [] };
    }),

  ort: inPraxis
    .input(z.object({ id: z.uuid(), ort: ortEingabe }))
    .mutation(async ({ ctx, input }) => {
      const termin = await terminLaden(ctx, input.id);
      // Den bisherigen Ort behalten geht auch, wenn die Praxis ihn inzwischen entfernt hat.
      const ort =
        input.ort && input.ort === termin.ort ? termin.ort : await ortPruefen(ctx, input.ort);
      await ctx.db.update(schema.termine).set({ ort }).where(eq(schema.termine.id, termin.id));
      await protokollieren(ctx, "ort", "termin", termin.id);
    }),

  loeschen: inPraxis
    .input(z.object({ id: z.uuid(), ganzeSerie: z.boolean().default(false) }))
    .mutation(async ({ ctx, input }) => {
      const termin = await terminLaden(ctx, input.id);
      if (termin.status !== "geplant") {
        throw new TRPCError({
          code: "CONFLICT",
          message: "Nur geplante Termine lassen sich löschen.",
        });
      }
      if (input.ganzeSerie && termin.serieId) {
        // Nur künftige, noch geplante Termine der Serie.
        await ctx.db.delete(schema.termine).where(
          and(
            eq(schema.termine.praxisId, ctx.praxis.id),
            eq(schema.termine.serieId, termin.serieId),
            eq(schema.termine.status, "geplant"),
            gte(schema.termine.beginn, termin.beginn),
            // Termine mit Zahlungsversuch bleiben, die Zahlung braucht ihren Termin.
            notExists(
              ctx.db
                .select({ id: schema.zahlungen.id })
                .from(schema.zahlungen)
                .where(
                  and(
                    eq(schema.zahlungen.praxisId, ctx.praxis.id),
                    eq(schema.zahlungen.terminId, schema.termine.id),
                  ),
                ),
            ),
          ),
        );
      } else {
        const [zahlung] = await ctx.db
          .select({ id: schema.zahlungen.id })
          .from(schema.zahlungen)
          .where(
            and(
              eq(schema.zahlungen.praxisId, ctx.praxis.id),
              eq(schema.zahlungen.terminId, termin.id),
            ),
          )
          .limit(1);
        if (zahlung) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "Der Termin ist schon kassiert. Bitte als abgesagt markieren.",
          });
        }
        await ctx.db.delete(schema.termine).where(eq(schema.termine.id, termin.id));
      }
      await protokollieren(ctx, "geloescht", "termin", termin.id, { serie: input.ganzeSerie });
    }),
});
