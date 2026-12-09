import { schema } from "@lumiva/db";
import { formatDatum, formatHonorarnoteNummer, kassierbar, wienDatum } from "@lumiva/domain";
import { TRPCError } from "@trpc/server";
import { and, eq, gt } from "drizzle-orm";
import { z } from "zod";
import { HellocashFehler, hellocashClient, ZAHLUNGSARTEN } from "../hellocash";
import { patientenFilter } from "../sichtbarkeit";
import { inhaberIn, inPraxis, router } from "../trpc";
import { enc, protokollieren } from "../werkzeuge";
import {
  bezahlteSitzungen,
  type HellocashKonto,
  hellocashKontoLaden,
  kassieren,
  offenCent,
  termineAufNote,
  type Ziel,
} from "../zahlungen";

type Ctx = Parameters<typeof patientenFilter>[0];
type PraxisCtx = Parameters<typeof protokollieren>[0];

/** Fehler von helloCash als Meldung für die Oberfläche, ohne Antwortinhalt. */
export function alsTrpcFehler(e: unknown): never {
  if (e instanceof HellocashFehler)
    throw new TRPCError({ code: "BAD_GATEWAY", message: e.message });
  throw e;
}

async function kontoPflicht(ctx: Ctx): Promise<HellocashKonto> {
  const konto = await hellocashKontoLaden(ctx.db, ctx.praxis);
  if (!konto) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Die Registrierkasse helloCash ist noch nicht eingerichtet (Einstellungen).",
    });
  }
  return konto;
}

/** Offene Honorarnote, die die Person sehen darf. */
async function offeneNote(ctx: Ctx, id: string) {
  const [zeile] = await ctx.db
    .select({ note: schema.honorarnoten })
    .from(schema.honorarnoten)
    .innerJoin(schema.patienten, eq(schema.patienten.id, schema.honorarnoten.patientId))
    .where(and(patientenFilter(ctx), eq(schema.honorarnoten.id, id)));
  if (!zeile) throw new TRPCError({ code: "NOT_FOUND", message: "Honorarnote nicht gefunden." });
  if (zeile.note.storniertAm)
    throw new TRPCError({ code: "CONFLICT", message: "Die Honorarnote ist storniert." });
  if (zeile.note.bezahltAm)
    throw new TRPCError({ code: "CONFLICT", message: "Die Honorarnote ist bereits bezahlt." });
  return zeile.note;
}

/**
 * Erledigte oder ausgefallene Sitzung mit Honorar, die noch niemand bezahlt hat.
 * Mit `abschliessen` wird eine begonnene, noch geplante Sitzung zuerst als erledigt vermerkt,
 * damit am Ende der Sitzung ein Klick reicht.
 */
async function offeneSitzung(ctx: Ctx & PraxisCtx, id: string, abschliessen: boolean) {
  const [zeile] = await ctx.db
    .select({ termin: schema.termine })
    .from(schema.termine)
    .innerJoin(schema.patienten, eq(schema.patienten.id, schema.termine.patientId))
    .where(and(patientenFilter(ctx), eq(schema.termine.id, id)));
  if (!zeile) throw new TRPCError({ code: "NOT_FOUND", message: "Termin nicht gefunden." });
  const [bezahlt, aufNote] = await Promise.all([
    bezahlteSitzungen(ctx.db, ctx.praxis.id, [id]),
    termineAufNote(ctx.db, ctx.praxis.id, [id]),
  ]);
  let t = zeile.termin;
  if (bezahlt.size > 0)
    throw new TRPCError({ code: "CONFLICT", message: "Die Sitzung ist bereits bezahlt." });
  // Steht sie schon auf einer Honorarnote, wird über die Note bezahlt (Rest oder Zahllink).
  // So können Sitzung und Note nicht gleichzeitig kassiert werden.
  if (aufNote.size > 0)
    throw new TRPCError({
      code: "CONFLICT",
      message: "Die Sitzung steht schon auf einer Honorarnote; bitte dort kassieren.",
    });
  const k = kassierbar({ ...t, bezahlt: false, abgerechnet: false }, new Date());
  if (!k || (k.abschliessen && !abschliessen))
    throw new TRPCError({
      code: "CONFLICT",
      message: "Erst die Sitzung als erledigt markieren, dann kassieren.",
    });
  if (k.abschliessen) {
    const [neu] = await ctx.db
      .update(schema.termine)
      .set({ status: "erledigt", ausfallhonorarCent: null })
      .where(and(eq(schema.termine.id, t.id), eq(schema.termine.status, "geplant")))
      .returning();
    if (!neu) throw new TRPCError({ code: "CONFLICT", message: "Der Termin wurde eben geändert." });
    t = neu;
    await protokollieren(ctx, "status", "termin", t.id, { status: "erledigt" });
  }
  const betragCent = k.betragCent;
  return { termin: t, betragCent };
}

const geheim = z.string().trim().max(2000);
const zahlungsart = z.enum(ZAHLUNGSARTEN);

export const zahlungenRouter = router({
  /** Ob die Praxis über helloCash kassieren kann; für die Knöpfe. */
  verfuegbar: inPraxis.query(async ({ ctx }) => {
    const konto = await hellocashKontoLaden(ctx.db, ctx.praxis);
    return { kasse: konto !== null, testmodus: konto?.testmodus ?? false };
  }),

  /** Einstellungen für den Inhaber. Das Token verlässt den Server nie. */
  einstellungen: inhaberIn.query(async ({ ctx }) => {
    const konto = await hellocashKontoLaden(ctx.db, ctx.praxis);
    // Für die Auswahl des Kassiers; ist helloCash gerade nicht erreichbar, bleibt nur der gespeicherte.
    const mitarbeiter = konto
      ? await hellocashClient(konto.token)
          .mitarbeiter()
          .catch(() => [])
      : [];
    return {
      eingerichtet: konto !== null,
      kassierId: konto?.kassierId ?? null,
      kassierName: konto?.kassierName ?? null,
      steuersatz: konto?.steuersatz ?? 0,
      testmodus: konto?.testmodus ?? false,
      mitarbeiter,
    };
  }),

  /** Prüft das Token bei helloCash (Mitarbeiter und Steuersätze) und speichert den Zugang. */
  speichern: inhaberIn
    .input(
      z.object({
        /** Leer: bisheriges Token behalten. */
        token: geheim.optional(),
        kassierId: z.number().int().positive().nullable().default(null),
        steuersatz: z.number().int().min(0).max(100).default(0),
        testmodus: z.boolean().default(false),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const id = ctx.praxis.id;
      const bisher = await hellocashKontoLaden(ctx.db, ctx.praxis);
      const token = input.token || bisher?.token;
      if (!token)
        throw new TRPCError({ code: "BAD_REQUEST", message: "Bitte das API-Token angeben." });
      const client = hellocashClient(token);
      const [mitarbeiter, steuersaetze] = await Promise.all([
        client.mitarbeiter(),
        client.steuersaetze(),
      ]).catch(alsTrpcFehler);
      if (!steuersaetze.includes(input.steuersatz))
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `In helloCash ist kein Steuersatz von ${input.steuersatz} % aktiv. Bitte dort aktivieren.`,
        });
      const kassier = input.kassierId
        ? mitarbeiter.find((m) => m.id === input.kassierId)
        : undefined;
      if (input.kassierId && !kassier)
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Diesen Kassier gibt es in helloCash nicht.",
        });
      const werte = {
        apiTokenEnc: enc(ctx.praxis, "hellocash_konten.api_token", id, token),
        kassierId: kassier?.id ?? null,
        kassierName: kassier?.name ?? null,
        steuersatz: input.steuersatz,
        testmodus: input.testmodus,
        geaendertAm: new Date(),
      };
      await ctx.db
        .insert(schema.hellocashKonten)
        .values({ praxisId: id, ...werte })
        .onConflictDoUpdate({ target: schema.hellocashKonten.praxisId, set: werte });
      await protokollieren(ctx, "hellocash_eingerichtet", "praxis", id, {
        tokenNeu: Boolean(input.token),
        testmodus: input.testmodus,
      });
    }),

  trennen: inhaberIn.mutation(async ({ ctx }) => {
    await ctx.db
      .delete(schema.hellocashKonten)
      .where(eq(schema.hellocashKonten.praxisId, ctx.praxis.id));
    await protokollieren(ctx, "hellocash_getrennt", "praxis", ctx.praxis.id);
  }),

  /**
   * Kassiert eine Sitzung gleich danach oder den offenen Rest einer Honorarnote: bucht den Beleg
   * in helloCash und vermerkt die Zahlung. Die Karte zieht die Praxis selbst am Terminal durch.
   */
  kassieren: inPraxis
    .input(
      z.union([
        z.object({
          terminId: z.uuid(),
          abschliessen: z.boolean().default(false),
          zahlungsart,
        }),
        z.object({ honorarnoteId: z.uuid(), zahlungsart }),
      ]),
    )
    .mutation(async ({ ctx, input }) => {
      // Zuerst prüfen, damit „Erledigt · kassieren“ ohne Kasse nichts am Termin ändert.
      const konto = await kontoPflicht(ctx);
      let ziel: Ziel;
      let betragCent: number;
      let bezeichnung: string;
      let text: string;
      if ("terminId" in input) {
        const s = await offeneSitzung(ctx, input.terminId, input.abschliessen);
        const datum = formatDatum(wienDatum(s.termin.beginn));
        ziel = { honorarnoteId: null, terminId: s.termin.id };
        betragCent = s.betragCent;
        // Auf dem Beleg nur das Datum, nichts über Person oder Behandlung.
        bezeichnung = `Honorar Sitzung ${datum}`;
        text = `Sitzung vom ${datum}`;
      } else {
        const note = await offeneNote(ctx, input.honorarnoteId);
        const nummer = formatHonorarnoteNummer(note.jahr, note.laufendeNummer);
        ziel = { honorarnoteId: note.id, terminId: null };
        betragCent = await offenCent(ctx.db, note);
        bezeichnung = `Honorar lt. Honorarnote ${nummer}`;
        text = `Honorarnote ${nummer}`;
        if (betragCent === 0)
          throw new TRPCError({
            code: "CONFLICT",
            message: "Die Honorarnote ist bereits bezahlt.",
          });
      }
      // Doppelklick: Wird gerade dafür gebucht, nicht noch einmal.
      const [laeuft] = await ctx.db
        .select({ id: schema.zahlungen.id })
        .from(schema.zahlungen)
        .where(
          and(
            eq(schema.zahlungen.praxisId, ctx.praxis.id),
            ziel.honorarnoteId === null
              ? eq(schema.zahlungen.terminId, ziel.terminId)
              : eq(schema.zahlungen.honorarnoteId, ziel.honorarnoteId),
            eq(schema.zahlungen.status, "offen"),
            gt(schema.zahlungen.erstelltAm, new Date(Date.now() - 60_000)),
          ),
        );
      if (laeuft)
        throw new TRPCError({ code: "CONFLICT", message: "Wird gerade kassiert, einen Moment." });

      const { zahlungId, beleg } = await kassieren({
        db: ctx.db,
        praxisId: ctx.praxis.id,
        konto,
        ziel,
        betragCent,
        zahlungsart: input.zahlungsart,
        bezeichnung,
        text,
      }).catch(alsTrpcFehler);
      await protokollieren(
        ctx,
        "kassiert",
        ziel.terminId ? "termin" : "honorarnote",
        ziel.terminId ?? ziel.honorarnoteId,
        { zahlung: zahlungId, betragCent, zahlungsart: input.zahlungsart, test: konto.testmodus },
      );
      return {
        betragCent,
        zahlungsart: input.zahlungsart,
        belegNummer: beleg.nummer,
        link: beleg.link,
        qr: beleg.qr,
        test: konto.testmodus,
      };
    }),
});
