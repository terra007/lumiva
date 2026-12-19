import { schema } from "@lumiva/db";
import {
  formatDatum,
  formatEuro,
  formatHonorarnoteNummer,
  kassierbar,
  wienDatum,
  wienZeit,
} from "@lumiva/domain";
import { TRPCError } from "@trpc/server";
import { and, eq, gt, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { HellocashFehler, hellocashClient, ZAHLUNGSARTEN } from "../hellocash";
import { MollieFehler, mollieClient } from "../mollie";
import { patientenFilter } from "../sichtbarkeit";
import { inhaberIn, inPraxis, router } from "../trpc";
import { enc, protokollieren } from "../werkzeuge";
import {
  bezahlteSitzungen,
  geparktAbgleichen,
  geparkteVerwerfen,
  geparkteZahlungen,
  type HellocashKonto,
  hellocashKontoLaden,
  karteMollie,
  kassieren,
  mollieKontoLaden,
  offenCent,
  parken,
  parkReferenz,
  termineAufNote,
  type Ziel,
} from "../zahlungen";

type Ctx = Parameters<typeof patientenFilter>[0];
type PraxisCtx = Parameters<typeof protokollieren>[0];

/** Fehler von helloCash als Meldung für die Oberfläche, ohne Antwortinhalt. */
export function alsTrpcFehler(e: unknown): never {
  if (e instanceof HellocashFehler || e instanceof MollieFehler)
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
      message: "Erst „Sitzung beendet“ wählen, dann kassieren.",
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

/**
 * Beim Kassieren geänderter Betrag: wird das Honorar der Sitzung (bei „nicht erschienen“ das
 * Ausfallhonorar), damit Beleg und spätere Honorarnote übereinstimmen. Vorgabe ist der Preis der
 * Sitzungsart; nur das Protokoll hält fest, dass und wie geändert wurde.
 */
async function honorarUebernehmen(
  ctx: Ctx & PraxisCtx,
  termin: { id: string; status: string },
  vorherCent: number,
  betragCent: number,
) {
  if (betragCent === vorherCent) return;
  const ausfall = termin.status === "nicht_erschienen";
  await ctx.db
    .update(schema.termine)
    .set(ausfall ? { ausfallhonorarCent: betragCent } : { honorarCent: betragCent })
    .where(eq(schema.termine.id, termin.id));
  await protokollieren(ctx, "honorar", "termin", termin.id, { vorherCent, betragCent });
}

/**
 * Was kassiert wird: eine Sitzung gleich danach oder der offene Rest einer Honorarnote.
 * Auf dem Beleg nur Datum bzw. Nummer der Note, nichts über Person oder Behandlung.
 */
async function kassierZiel(
  ctx: Ctx & PraxisCtx,
  input:
    | { terminId: string; abschliessen: boolean; betragCent?: number }
    | { honorarnoteId: string },
) {
  if ("terminId" in input) {
    const s = await offeneSitzung(ctx, input.terminId, input.abschliessen);
    const datum = formatDatum(wienDatum(s.termin.beginn));
    const betragCent = input.betragCent ?? s.betragCent;
    return {
      ziel: { honorarnoteId: null, terminId: s.termin.id } satisfies Ziel as Ziel,
      betragCent,
      /** Vor dem Buchen aufrufen: übernimmt einen geänderten Betrag als Honorar der Sitzung. */
      uebernehmen: () => honorarUebernehmen(ctx, s.termin, s.betragCent, betragCent),
      bezeichnung: `Honorar Sitzung ${datum}`,
      text: `Sitzung vom ${datum}`,
      name: `Sitzung ${datum.slice(0, 6)} ${wienZeit(s.termin.beginn)}`,
    };
  }
  const note = await offeneNote(ctx, input.honorarnoteId);
  const nummer = formatHonorarnoteNummer(note.jahr, note.laufendeNummer);
  const betragCent = await offenCent(ctx.db, note);
  if (betragCent === 0)
    throw new TRPCError({ code: "CONFLICT", message: "Die Honorarnote ist bereits bezahlt." });
  return {
    ziel: { honorarnoteId: note.id, terminId: null } satisfies Ziel as Ziel,
    betragCent,
    bezeichnung: `Honorar lt. Honorarnote ${nummer}`,
    text: `Honorarnote ${nummer}`,
    name: `Honorarnote ${nummer}`,
    uebernehmen: async () => {},
  };
}

function geparkteFuer(ctx: Ctx & PraxisCtx, ziel: Ziel) {
  return geparkteZahlungen(
    ctx.db,
    ctx.praxis.id,
    ziel.terminId ? { terminIds: [ziel.terminId] } : { honorarnoteId: ziel.honorarnoteId ?? "" },
  );
}

const UNKLAR =
  "Der geparkte Beleg ist in helloCash nicht mehr offen, aber auch nicht als kassiert zu finden. Bitte in helloCash nachsehen; wurde er verworfen, hier „Beleg zurückziehen“.";

/** Kartenzahlung (geparkt oder Mollie), deren Patient die Person sehen darf (wie bei Sitzung und Note). */
async function geparkteZahlung(ctx: Ctx & PraxisCtx, zahlungId: string) {
  const [zahlung] = await ctx.db
    .select()
    .from(schema.zahlungen)
    .where(and(eq(schema.zahlungen.praxisId, ctx.praxis.id), eq(schema.zahlungen.id, zahlungId)));
  const sichtbar = !(zahlung?.geparktId || zahlung?.mollieId)
    ? []
    : zahlung.terminId
      ? await ctx.db
          .select({ id: schema.termine.id })
          .from(schema.termine)
          .innerJoin(schema.patienten, eq(schema.patienten.id, schema.termine.patientId))
          .where(and(patientenFilter(ctx), eq(schema.termine.id, zahlung.terminId)))
      : await ctx.db
          .select({ id: schema.honorarnoten.id })
          .from(schema.honorarnoten)
          .innerJoin(schema.patienten, eq(schema.patienten.id, schema.honorarnoten.patientId))
          .where(
            and(patientenFilter(ctx), eq(schema.honorarnoten.id, zahlung.honorarnoteId ?? "")),
          );
  if (!zahlung || sichtbar.length === 0)
    throw new TRPCError({ code: "NOT_FOUND", message: "Zahlung nicht gefunden." });
  return zahlung;
}

/**
 * Betrag einer Sitzung, wenn er beim Kassieren von der Vorgabe der Sitzungsart abweicht.
 * Eine Honorarnote ist unveränderlich: Dort wird immer der offene Rest kassiert.
 */
const betragEingabe = z.number().int().min(1).max(1_000_000).optional();

const zielEingabe = z.union([
  z.object({
    terminId: z.uuid(),
    abschliessen: z.boolean().default(false),
    betragCent: betragEingabe,
  }),
  z.object({ honorarnoteId: z.uuid() }),
]);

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
          betragCent: betragEingabe,
          zahlungsart,
        }),
        z.object({ honorarnoteId: z.uuid(), zahlungsart }),
      ]),
    )
    .mutation(async ({ ctx, input }) => {
      // Zuerst prüfen, damit „Sitzung beendet · kassieren“ ohne Kasse nichts am Termin ändert.
      const konto = await kontoPflicht(ctx);
      const { ziel, betragCent, bezeichnung, text, uebernehmen } = await kassierZiel(ctx, input);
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
            isNull(schema.zahlungen.geparktId),
            isNull(schema.zahlungen.mollieId),
            gt(schema.zahlungen.erstelltAm, new Date(Date.now() - 60_000)),
          ),
        );
      if (laeuft)
        throw new TRPCError({ code: "CONFLICT", message: "Wird gerade kassiert, einen Moment." });
      // Liegt der Beleg schon für Tap to Pay in helloCash, dort verwerfen (z. B. doch bar).
      await geparkteVerwerfen(
        ctx.db,
        konto,
        await geparkteFuer(ctx, ziel),
        await mollieKontoLaden(ctx.db, ctx.praxis),
      ).catch(alsTrpcFehler);

      await uebernehmen();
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

  /**
   * Karte mit Tap to Pay: parkt den Beleg in helloCash. Die Praxis öffnet ihn in der helloCash-App
   * unter „Geparkt“ und kassiert ihn dort mit Mollie Tap to Pay. Ist schon einer geparkt und noch
   * offen, bleibt es bei diesem.
   */
  parken: inPraxis.input(zielEingabe).mutation(async ({ ctx, input }) => {
    const konto = await kontoPflicht(ctx);
    const mollie = await mollieKontoLaden(ctx.db, ctx.praxis);
    const z = await kassierZiel(ctx, input);
    // Doppelklick oder zwei Geräte: Wird gerade geparkt, nicht noch einmal.
    const [laeuft] = await ctx.db
      .select({ id: schema.zahlungen.id })
      .from(schema.zahlungen)
      .where(
        and(
          eq(schema.zahlungen.praxisId, ctx.praxis.id),
          z.ziel.terminId
            ? eq(schema.zahlungen.terminId, z.ziel.terminId)
            : eq(schema.zahlungen.honorarnoteId, z.ziel.honorarnoteId ?? ""),
          eq(schema.zahlungen.status, "offen"),
          isNull(schema.zahlungen.geparktId),
          isNull(schema.zahlungen.mollieId),
          gt(schema.zahlungen.erstelltAm, new Date(Date.now() - 60_000)),
        ),
      );
    if (laeuft)
      throw new TRPCError({ code: "CONFLICT", message: "Wird gerade kassiert, einen Moment." });
    for (const bisher of await geparkteFuer(ctx, z.ziel)) {
      const stand = await geparktAbgleichen(ctx.db, konto, bisher, mollie).catch(alsTrpcFehler);
      if (stand.status === "unklar") throw new TRPCError({ code: "CONFLICT", message: UNKLAR });
      // Wartet schon eine Kartenzahlung mit anderem Betrag, erst diese zurückziehen.
      if (stand.status === "offen" && bisher.betragCent !== z.betragCent)
        throw new TRPCError({
          code: "CONFLICT",
          message: `Es wartet schon eine Kartenzahlung über ${formatEuro(bisher.betragCent)}. Erst zurückziehen, dann mit dem neuen Betrag kassieren.`,
        });
      if (stand.status === "offen")
        return {
          zahlungId: bisher.id,
          betragCent: bisher.betragCent,
          ...(bisher.mollieId
            ? { name: mollie?.terminalName ?? "Tap to Pay", art: "mollie" as const }
            : { name: `${z.name} · ${parkReferenz(bisher.id)}`, art: "geparkt" as const }),
          testLink: null,
        };
      if (stand.status === "bezahlt" || stand.status === "belegFehlt")
        throw new TRPCError({ code: "CONFLICT", message: "Die Zahlung ist bereits kassiert." });
    }
    await z.uebernehmen();
    // Mit Mollie erscheint die Zahlung gleich in der Mollie-App (Tap to Pay).
    if (mollie?.terminalId) {
      const { zahlungId, testLink } = await karteMollie({
        db: ctx.db,
        praxisId: ctx.praxis.id,
        mollie,
        ziel: z.ziel,
        betragCent: z.betragCent,
        beschreibung: z.bezeichnung,
      }).catch(alsTrpcFehler);
      await protokollieren(
        ctx,
        "tap_to_pay",
        z.ziel.terminId ? "termin" : "honorarnote",
        z.ziel.terminId ?? z.ziel.honorarnoteId,
        { zahlung: zahlungId, betragCent: z.betragCent, test: mollie.test },
      );
      return {
        zahlungId,
        betragCent: z.betragCent,
        name: mollie.terminalName ?? "Tap to Pay",
        art: "mollie" as const,
        testLink,
      };
    }
    const { zahlungId, name } = await parken({
      db: ctx.db,
      praxisId: ctx.praxis.id,
      konto,
      ziel: z.ziel,
      betragCent: z.betragCent,
      name: z.name,
      bezeichnung: z.bezeichnung,
    }).catch(alsTrpcFehler);
    await protokollieren(
      ctx,
      "geparkt",
      z.ziel.terminId ? "termin" : "honorarnote",
      z.ziel.terminId ?? z.ziel.honorarnoteId,
      { zahlung: zahlungId, betragCent: z.betragCent },
    );
    return {
      zahlungId,
      betragCent: z.betragCent,
      name,
      art: "geparkt" as const,
      testLink: null,
    };
  }),

  /** Stand einer geparkten Zahlung; kassiert die Praxis sie in der helloCash-App, wird sie bezahlt. */
  geparkt: inPraxis.input(z.object({ zahlungId: z.uuid() })).query(async ({ ctx, input }) => {
    const konto = await kontoPflicht(ctx);
    const zahlung = await geparkteZahlung(ctx, input.zahlungId);
    const vorher = zahlung.status;
    const stand = await geparktAbgleichen(
      ctx.db,
      konto,
      zahlung,
      await mollieKontoLaden(ctx.db, ctx.praxis),
    ).catch(alsTrpcFehler);
    if (vorher === "offen" && stand.status === "bezahlt")
      await protokollieren(
        ctx,
        "kassiert",
        zahlung.terminId ? "termin" : "honorarnote",
        zahlung.terminId ?? zahlung.honorarnoteId,
        {
          zahlung: zahlung.id,
          betragCent: zahlung.betragCent,
          zahlungsart: stand.beleg.zahlungsart,
        },
      );
    const art = zahlung.mollieId ? ("mollie" as const) : ("geparkt" as const);
    if (stand.status === "bezahlt")
      return {
        status: stand.status,
        art,
        betragCent: zahlung.betragCent,
        zahlungsart: stand.beleg.zahlungsart,
        belegNummer: stand.beleg.nummer,
      };
    if (stand.status === "belegFehlt")
      return { status: stand.status, art, betragCent: zahlung.betragCent, meldung: stand.meldung };
    return { status: stand.status, art, betragCent: zahlung.betragCent };
  }),

  /**
   * Zieht einen geparkten Beleg zurück: in helloCash verwerfen, hier nicht bezahlt. Danach lässt
   * sich die Sitzung wieder ändern, abrechnen oder neu kassieren.
   */
  parkZurueckziehen: inPraxis
    .input(z.object({ zahlungId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      const konto = await kontoPflicht(ctx);
      const zahlung = await geparkteZahlung(ctx, input.zahlungId);
      await geparkteVerwerfen(
        ctx.db,
        konto,
        [zahlung],
        await mollieKontoLaden(ctx.db, ctx.praxis),
      ).catch(alsTrpcFehler);
      await protokollieren(
        ctx,
        "park_zurueckgezogen",
        zahlung.terminId ? "termin" : "honorarnote",
        zahlung.terminId ?? zahlung.honorarnoteId,
        { zahlung: zahlung.id },
      );
    }),

  /** Einstellungen für Tap to Pay über Mollie, nur für den Inhaber. Der Schlüssel bleibt am Server. */
  mollieEinstellungen: inhaberIn.query(async ({ ctx }) => {
    const m = await mollieKontoLaden(ctx.db, ctx.praxis);
    const geraete = m
      ? await mollieClient(m.schluessel)
          .geraete()
          .catch(() => [])
      : [];
    return {
      eingerichtet: m !== null,
      test: m?.test ?? false,
      terminalId: m?.terminalId ?? null,
      terminalName: m?.terminalName ?? null,
      geraete,
    };
  }),

  /**
   * Prüft den Mollie-Schlüssel (Geräte abrufen) und speichert ihn. Gibt es genau ein Gerät, wird es
   * gleich gewählt; sonst danach in den Einstellungen.
   */
  mollieSpeichern: inhaberIn
    .input(
      z.object({
        /** Leer: bisherigen Schlüssel behalten. */
        schluessel: geheim.optional(),
        terminalId: z.string().trim().max(100).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const id = ctx.praxis.id;
      const bisher = await mollieKontoLaden(ctx.db, ctx.praxis);
      const schluessel = input.schluessel || bisher?.schluessel;
      if (!schluessel)
        throw new TRPCError({ code: "BAD_REQUEST", message: "Bitte den API-Schlüssel angeben." });
      if (!/^(live|test)_\w+$/.test(schluessel))
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Der Mollie-API-Schlüssel beginnt mit live_ oder test_.",
        });
      const geraete = (await mollieClient(schluessel).geraete().catch(alsTrpcFehler)).filter(
        (g) => g.aktiv,
      );
      const wunsch = input.terminalId || (input.schluessel ? undefined : bisher?.terminalId);
      const geraet = wunsch
        ? geraete.find((g) => g.id === wunsch)
        : geraete.length === 1
          ? geraete[0]
          : undefined;
      if (wunsch && !geraet)
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Dieses Gerät gibt es bei Mollie nicht.",
        });
      const werte = {
        apiKeyEnc: enc(ctx.praxis, "mollie_konten.api_key", id, schluessel),
        terminalId: geraet?.id ?? null,
        terminalName: geraet?.name ?? null,
        geaendertAm: new Date(),
      };
      await ctx.db
        .insert(schema.mollieKonten)
        .values({ praxisId: id, ...werte })
        .onConflictDoUpdate({ target: schema.mollieKonten.praxisId, set: werte });
      await protokollieren(ctx, "mollie_eingerichtet", "praxis", id, {
        schluesselNeu: Boolean(input.schluessel),
        geraet: Boolean(geraet),
      });
      return { geraete: geraete.length, gewaehlt: geraet?.name ?? null };
    }),

  mollieTrennen: inhaberIn.mutation(async ({ ctx }) => {
    const [offen] = await ctx.db
      .select({ id: schema.zahlungen.id })
      .from(schema.zahlungen)
      .where(
        and(
          eq(schema.zahlungen.praxisId, ctx.praxis.id),
          eq(schema.zahlungen.status, "offen"),
          isNotNull(schema.zahlungen.mollieId),
        ),
      )
      .limit(1);
    if (offen)
      throw new TRPCError({
        code: "CONFLICT",
        message: "Es ist noch eine Kartenzahlung offen. Bitte erst kassieren oder zurückziehen.",
      });
    await ctx.db.delete(schema.mollieKonten).where(eq(schema.mollieKonten.praxisId, ctx.praxis.id));
    await protokollieren(ctx, "mollie_getrennt", "praxis", ctx.praxis.id);
  }),
});
