/**
 * Zahlungen von Sitzungen und Honorarnoten. Kassiert wird über die Registrierkasse helloCash:
 * - Bar: LUMIVA bucht gleich einen signierten Beleg und vermerkt die Zahlung.
 * - Karte mit Tap to Pay: LUMIVA parkt den Beleg in helloCash. Die Praxis kassiert ihn in der
 *   helloCash-App mit Mollie; LUMIVA erkennt danach den gebuchten Beleg und vermerkt die Zahlung.
 *   Kartenzahlungen kann helloCash über die API nicht selbst auslösen.
 *
 * Ältere Zahlungen (art „terminal“ und „online“) kamen über SumUp und bleiben als Nachweis stehen.
 *
 * Die Honorarnote selbst bleibt unverändert; gesetzt wird nur bezahltAm, wie beim händischen
 * Vermerk „Bezahlt“.
 */
import { type Datenbank, schema } from "@lumiva/db";
import { entschluesseln } from "@lumiva/db/crypto";
import { formatDatum, formatHonorarnoteNummer, wienDatum } from "@lumiva/domain";
import { and, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import {
  type Beleg,
  HellocashFehler,
  hellocashClient,
  type KassierterBeleg,
  type Zahlungsart,
} from "./hellocash";
import { istTestSchluessel, MollieFehler, mollieClient, mollieFertig } from "./mollie";

type Praxis = { id: string; schluessel: Buffer };

export type HellocashKonto = {
  token: string;
  kassierId: number | null;
  kassierName: string | null;
  steuersatz: number;
  testmodus: boolean;
};

export async function hellocashKontoLaden(
  db: Datenbank,
  praxis: Praxis,
): Promise<HellocashKonto | null> {
  const [k] = await db
    .select()
    .from(schema.hellocashKonten)
    .where(eq(schema.hellocashKonten.praxisId, praxis.id));
  if (!k) return null;
  return {
    token: entschluesseln(
      k.apiTokenEnc,
      praxis.schluessel,
      `hellocash_konten.api_token:${praxis.id}`,
    ),
    kassierId: k.kassierId,
    kassierName: k.kassierName,
    steuersatz: k.steuersatz,
    testmodus: k.testmodus,
  };
}

export type MollieKonto = {
  schluessel: string;
  terminalId: string | null;
  terminalName: string | null;
  test: boolean;
};

export async function mollieKontoLaden(db: Datenbank, praxis: Praxis): Promise<MollieKonto | null> {
  const [k] = await db
    .select()
    .from(schema.mollieKonten)
    .where(eq(schema.mollieKonten.praxisId, praxis.id));
  if (!k) return null;
  const schluessel = entschluesseln(
    k.apiKeyEnc,
    praxis.schluessel,
    `mollie_konten.api_key:${praxis.id}`,
  );
  return {
    schluessel,
    terminalId: k.terminalId,
    terminalName: k.terminalName,
    test: istTestSchluessel(schluessel),
  };
}

/** Eine Zahlung, wie sie auf der Honorarnote vermerkt wird. */
export type Teilzahlung = { am: string; betragCent: number; zahlungsart: string };

function teilzahlung(z: {
  betragCent: number;
  am: Date | null;
  art: "terminal" | "online" | "kasse";
  zahlungsart: string | null;
}): Teilzahlung {
  return {
    betragCent: z.betragCent,
    am: wienDatum(z.am ?? new Date()),
    // Über SumUp ging es immer mit Karte.
    zahlungsart: z.zahlungsart ?? "Karte",
  };
}

/** Bezahlte Sitzungen (gleich nach der Sitzung kassiert), je Termin mit Betrag und Wiener Datum. */
export async function bezahlteSitzungen(
  db: Datenbank,
  praxisId: string,
  terminIds: string[],
): Promise<Map<string, Teilzahlung>> {
  if (terminIds.length === 0) return new Map();
  const zeilen = await db
    .select({
      terminId: schema.zahlungen.terminId,
      betragCent: schema.zahlungen.betragCent,
      am: schema.zahlungen.abgeschlossenAm,
      art: schema.zahlungen.art,
      zahlungsart: schema.zahlungen.zahlungsart,
    })
    .from(schema.zahlungen)
    .where(
      and(
        eq(schema.zahlungen.praxisId, praxisId),
        inArray(schema.zahlungen.terminId, terminIds),
        eq(schema.zahlungen.status, "bezahlt"),
      ),
    );
  return new Map(zeilen.map((z) => [z.terminId ?? "", teilzahlung(z)]));
}

/** Termine, die auf einer gültigen (nicht stornierten) Honorarnote stehen: Termin → Note. */
export async function termineAufNote(
  db: Datenbank,
  praxisId: string,
  terminIds: string[],
): Promise<Map<string, string>> {
  if (terminIds.length === 0) return new Map();
  const zeilen = await db
    .select({
      terminId: schema.honorarnotePositionen.terminId,
      honorarnoteId: schema.honorarnotePositionen.honorarnoteId,
    })
    .from(schema.honorarnotePositionen)
    .innerJoin(
      schema.honorarnoten,
      eq(schema.honorarnoten.id, schema.honorarnotePositionen.honorarnoteId),
    )
    .where(
      and(
        eq(schema.honorarnotePositionen.praxisId, praxisId),
        inArray(schema.honorarnotePositionen.terminId, terminIds),
        isNull(schema.honorarnoten.storniertAm),
      ),
    );
  return new Map(zeilen.map((z) => [z.terminId, z.honorarnoteId]));
}

/**
 * Was auf eine Honorarnote schon kassiert ist: die einzelnen Sitzungen gleich nach der Sitzung
 * und Zahlungen der Note selbst. Für den Zahlungsvermerk, den die ÖGK für den
 * Kostenzuschuss verlangt (https://oegk.at/psyche: „die bezahlte Honorarnote“).
 */
export async function notenZahlungen(
  db: Datenbank,
  praxisId: string,
  honorarnoteId: string,
): Promise<Teilzahlung[]> {
  const [sitzungen, fuerNote] = await Promise.all([
    db
      .select({ terminId: schema.honorarnotePositionen.terminId })
      .from(schema.honorarnotePositionen)
      .where(
        and(
          eq(schema.honorarnotePositionen.praxisId, praxisId),
          eq(schema.honorarnotePositionen.honorarnoteId, honorarnoteId),
        ),
      )
      .then((p) =>
        bezahlteSitzungen(
          db,
          praxisId,
          p.map((x) => x.terminId),
        ),
      ),
    db
      .select({
        betragCent: schema.zahlungen.betragCent,
        am: schema.zahlungen.abgeschlossenAm,
        art: schema.zahlungen.art,
        zahlungsart: schema.zahlungen.zahlungsart,
      })
      .from(schema.zahlungen)
      .where(
        and(
          eq(schema.zahlungen.praxisId, praxisId),
          eq(schema.zahlungen.honorarnoteId, honorarnoteId),
          eq(schema.zahlungen.status, "bezahlt"),
        ),
      ),
  ]);
  return [...sitzungen.values(), ...fuerNote.map(teilzahlung)].sort((a, b) =>
    a.am.localeCompare(b.am),
  );
}

export function summe(zahlungen: Teilzahlung[]): number {
  return zahlungen.reduce((s, z) => s + z.betragCent, 0);
}

type NotenBetrag = { id: string; summeCent: number };

/**
 * Was auf Honorarnoten nach den kassierten Zahlungen (Sitzungen und Note selbst) noch offen ist,
 * in Cent, für mehrere Noten mit drei Abfragen.
 */
export async function offenJeNote(
  db: Datenbank,
  praxisId: string,
  noten: NotenBetrag[],
): Promise<Map<string, number>> {
  if (noten.length === 0) return new Map();
  const ids = noten.map((n) => n.id);
  const [positionen, fuerNoten] = await Promise.all([
    db
      .select({
        noteId: schema.honorarnotePositionen.honorarnoteId,
        terminId: schema.honorarnotePositionen.terminId,
      })
      .from(schema.honorarnotePositionen)
      .where(
        and(
          eq(schema.honorarnotePositionen.praxisId, praxisId),
          inArray(schema.honorarnotePositionen.honorarnoteId, ids),
        ),
      ),
    db
      .select({ noteId: schema.zahlungen.honorarnoteId, betragCent: schema.zahlungen.betragCent })
      .from(schema.zahlungen)
      .where(
        and(
          eq(schema.zahlungen.praxisId, praxisId),
          inArray(schema.zahlungen.honorarnoteId, ids),
          eq(schema.zahlungen.status, "bezahlt"),
        ),
      ),
  ]);
  const sitzungen = await bezahlteSitzungen(
    db,
    praxisId,
    positionen.map((p) => p.terminId),
  );
  const bezahlt = new Map<string, number>();
  const dazu = (id: string | null, cent: number) =>
    id && bezahlt.set(id, (bezahlt.get(id) ?? 0) + cent);
  for (const p of positionen) dazu(p.noteId, sitzungen.get(p.terminId)?.betragCent ?? 0);
  for (const z of fuerNoten) dazu(z.noteId, z.betragCent);
  return new Map(noten.map((n) => [n.id, Math.max(0, n.summeCent - (bezahlt.get(n.id) ?? 0))]));
}

/** Was auf einer Honorarnote nach den kassierten Zahlungen noch offen ist, in Cent. */
export async function offenCent(
  db: Datenbank,
  note: NotenBetrag & { praxisId: string },
): Promise<number> {
  return (await offenJeNote(db, note.praxisId, [note])).get(note.id) ?? note.summeCent;
}

/**
 * Vermerkt eine Honorarnote als bezahlt, sobald ihre Zahlungen die Summe decken.
 * Datum ist die letzte Zahlung. Liefert, ob die Note dadurch bezahlt wurde.
 */
export async function noteAusgleichen(
  db: Datenbank,
  praxisId: string,
  honorarnoteId: string,
): Promise<boolean> {
  const [note] = await db
    .select()
    .from(schema.honorarnoten)
    .where(
      and(eq(schema.honorarnoten.praxisId, praxisId), eq(schema.honorarnoten.id, honorarnoteId)),
    );
  if (!note || note.bezahltAm || note.storniertAm) return false;
  const zahlungen = await notenZahlungen(db, praxisId, honorarnoteId);
  if (zahlungen.length === 0 || summe(zahlungen) < note.summeCent) return false;
  await db
    .update(schema.honorarnoten)
    .set({ bezahltAm: zahlungen.at(-1)?.am ?? wienDatum(new Date()) })
    .where(
      and(
        eq(schema.honorarnoten.praxisId, praxisId),
        eq(schema.honorarnoten.id, note.id),
        isNull(schema.honorarnoten.bezahltAm),
      ),
    );
  return true;
}

/** Gültige (nicht stornierte) Honorarnote, auf der ein Termin steht. */
export async function noteMitTermin(db: Datenbank, praxisId: string, terminId: string) {
  const [zeile] = await db
    .select({ note: schema.honorarnoten })
    .from(schema.honorarnotePositionen)
    .innerJoin(
      schema.honorarnoten,
      eq(schema.honorarnoten.id, schema.honorarnotePositionen.honorarnoteId),
    )
    .where(
      and(
        eq(schema.honorarnotePositionen.praxisId, praxisId),
        eq(schema.honorarnotePositionen.terminId, terminId),
        isNull(schema.honorarnoten.storniertAm),
      ),
    );
  return zeile?.note ?? null;
}

export type Ziel =
  | { honorarnoteId: string; terminId: null }
  | { honorarnoteId: null; terminId: string };

/**
 * Bucht einen Beleg in helloCash und vermerkt die Zahlung. Steht die Sitzung schon auf einer
 * Honorarnote oder ist es die Note selbst, wird diese bezahlt, sobald ihre Zahlungen sie decken.
 *
 * Bleibt die Antwort von helloCash aus, bleibt die Zahlung „fehlgeschlagen“ stehen: Ob der Beleg
 * trotzdem gebucht wurde, zeigt nur helloCash. Nicht automatisch wiederholen (doppelter Beleg).
 */
export async function kassieren(opts: {
  db: Datenbank;
  praxisId: string;
  konto: HellocashKonto;
  ziel: Ziel;
  betragCent: number;
  zahlungsart: Zahlungsart;
  /** Bezeichnung der Leistung auf dem Beleg, ohne Namen oder Diagnose. */
  bezeichnung: string;
  text: string;
}): Promise<{ zahlungId: string; beleg: Beleg }> {
  const { db, praxisId, konto, ziel, betragCent, zahlungsart } = opts;
  const [zahlung] = await db
    .insert(schema.zahlungen)
    .values({ praxisId, ...ziel, art: "kasse", zahlungsart, betragCent })
    .returning({ id: schema.zahlungen.id });
  if (!zahlung) throw new Error("Zahlung nicht angelegt");
  let beleg: Beleg;
  try {
    beleg = await hellocashClient(konto.token).belegAnlegen({
      bezeichnung: opts.bezeichnung,
      betragCent,
      steuersatz: konto.steuersatz,
      zahlungsart,
      kassierId: konto.kassierId,
      text: opts.text,
      test: konto.testmodus,
    });
  } catch (e) {
    await db
      .update(schema.zahlungen)
      .set({ status: "fehlgeschlagen", abgeschlossenAm: new Date() })
      .where(eq(schema.zahlungen.id, zahlung.id));
    if (e instanceof HellocashFehler && e.status === 0)
      throw new HellocashFehler(
        "helloCash hat nicht geantwortet. Bitte in helloCash nachsehen, ob der Beleg gebucht wurde, bevor du noch einmal kassierst.",
        0,
      );
    throw e;
  }
  await alsBezahltVermerken(db, praxisId, zahlung.id, ziel, beleg);
  return { zahlungId: zahlung.id, beleg };
}

/**
 * Vermerkt eine Zahlung mit ihrem helloCash-Beleg als bezahlt. Steht die Sitzung auf einer
 * Honorarnote oder ist es die Note selbst, wird diese bezahlt, sobald ihre Zahlungen sie decken.
 */
async function alsBezahltVermerken(
  db: Datenbank,
  praxisId: string,
  zahlungId: string,
  ziel: { honorarnoteId: string | null; terminId: string | null },
  beleg: { id: number; nummer: string | null; link?: string | null; zahlungsart?: string },
) {
  await db.transaction(async (tx) => {
    const txDb = tx as unknown as Datenbank;
    await tx
      .update(schema.zahlungen)
      .set({
        status: "bezahlt",
        belegId: beleg.id,
        belegNummer: beleg.nummer,
        belegLink: beleg.link ?? null,
        ...(beleg.zahlungsart ? { zahlungsart: beleg.zahlungsart } : {}),
        abgeschlossenAm: new Date(),
      })
      .where(eq(schema.zahlungen.id, zahlungId));
    const noteId =
      ziel.honorarnoteId ??
      (ziel.terminId ? (await noteMitTermin(txDb, praxisId, ziel.terminId))?.id : null) ??
      null;
    if (noteId) await noteAusgleichen(txDb, praxisId, noteId);
  });
}

/** Kurze Referenz einer Zahlung auf dem geparkten Beleg, um den kassierten Beleg wiederzufinden. */
export function parkReferenz(zahlungId: string): string {
  return `LV-${zahlungId.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}

/** Solange eine Kartenzahlung offen ist, bleibt die Sitzung bzw. Honorarnote, wie sie ist. */
export const KARTE_OFFEN =
  "Dafür ist eine Kartenzahlung offen (Mollie-App oder in helloCash unter „Geparkt“). Bitte erst kassieren oder in LUMIVA zurückziehen.";

/**
 * Offene Kartenzahlungen je Ziel (Termin oder Honorarnote), die noch kassiert werden können:
 * in helloCash geparkt oder an Tap to Pay bei Mollie geschickt.
 */
export async function geparkteZahlungen(
  db: Datenbank,
  praxisId: string,
  ziel: { terminIds?: string[]; honorarnoteId?: string },
) {
  if (ziel.terminIds?.length === 0) return [];
  return db
    .select()
    .from(schema.zahlungen)
    .where(
      and(
        eq(schema.zahlungen.praxisId, praxisId),
        eq(schema.zahlungen.status, "offen"),
        or(isNotNull(schema.zahlungen.geparktId), isNotNull(schema.zahlungen.mollieId)),
        ziel.terminIds
          ? inArray(schema.zahlungen.terminId, ziel.terminIds)
          : eq(schema.zahlungen.honorarnoteId, ziel.honorarnoteId ?? ""),
      ),
    );
}

/**
 * Parkt einen Beleg in helloCash, den die Praxis in der helloCash-App mit Tap to Pay kassiert.
 * Name und Position tragen nur Datum bzw. Nummer der Note und eine Referenz, nie Namen.
 */
export async function parken(opts: {
  db: Datenbank;
  praxisId: string;
  konto: HellocashKonto;
  ziel: Ziel;
  betragCent: number;
  /** Name in der Liste „Geparkt“ der helloCash-App, z. B. „Sitzung 18.12. 20:00“. */
  name: string;
  bezeichnung: string;
}): Promise<{ zahlungId: string; name: string }> {
  const { db, praxisId, konto, ziel, betragCent } = opts;
  const [zahlung] = await db
    .insert(schema.zahlungen)
    .values({ praxisId, ...ziel, art: "kasse", zahlungsart: "Karte", betragCent })
    .returning({ id: schema.zahlungen.id });
  if (!zahlung) throw new Error("Zahlung nicht angelegt");
  const referenz = parkReferenz(zahlung.id);
  const name = `${opts.name} · ${referenz}`;
  try {
    const geparktId = await hellocashClient(konto.token).parken({
      name,
      bezeichnung: `${opts.bezeichnung} · ${referenz}`,
      betragCent,
      steuersatz: konto.steuersatz,
    });
    await db.update(schema.zahlungen).set({ geparktId }).where(eq(schema.zahlungen.id, zahlung.id));
  } catch (e) {
    await db
      .update(schema.zahlungen)
      .set({ status: "fehlgeschlagen", abgeschlossenAm: new Date() })
      .where(eq(schema.zahlungen.id, zahlung.id));
    if (e instanceof HellocashFehler && e.status === 0)
      throw new HellocashFehler(
        "helloCash hat nicht geantwortet. Bitte in helloCash unter „Geparkt“ nachsehen, bevor du noch einmal parkst.",
        0,
      );
    throw e;
  }
  return { zahlungId: zahlung.id, name };
}

/**
 * Karte mit Tap to Pay direkt über Mollie: schickt die Zahlung an das Gerät der Praxis; dort
 * erscheint sie gleich in der Mollie-App. Den Beleg bucht LUMIVA in helloCash, sobald Mollie
 * „paid“ meldet (geparktAbgleichen).
 */
export async function karteMollie(opts: {
  db: Datenbank;
  praxisId: string;
  mollie: MollieKonto;
  ziel: Ziel;
  betragCent: number;
  beschreibung: string;
}): Promise<{ zahlungId: string; testLink: string | null }> {
  const { db, praxisId, mollie, ziel, betragCent } = opts;
  const [zahlung] = await db
    .insert(schema.zahlungen)
    .values({ praxisId, ...ziel, art: "kasse", zahlungsart: "Karte", betragCent })
    .returning({ id: schema.zahlungen.id });
  if (!zahlung) throw new Error("Zahlung nicht angelegt");
  try {
    if (!mollie.terminalId)
      throw new MollieFehler("Bitte in den Einstellungen ein Gerät für Tap to Pay wählen.", 400);
    const m = await mollieClient(mollie.schluessel).zahlungAnlegen({
      betragCent,
      beschreibung: opts.beschreibung,
      terminalId: mollie.terminalId,
    });
    await db
      .update(schema.zahlungen)
      .set({ mollieId: m.id })
      .where(eq(schema.zahlungen.id, zahlung.id));
    return { zahlungId: zahlung.id, testLink: m.testLink };
  } catch (e) {
    await db
      .update(schema.zahlungen)
      .set({ status: "fehlgeschlagen", abgeschlossenAm: new Date() })
      .where(eq(schema.zahlungen.id, zahlung.id));
    if (e instanceof MollieFehler && e.status === 0)
      throw new MollieFehler(
        "Mollie hat nicht geantwortet. Bitte am Gerät nachsehen, ob die Zahlung angekommen ist, bevor du es noch einmal versuchst.",
        0,
      );
    throw e;
  }
}

/** Text auf dem helloCash-Beleg, wie beim Kassieren: nur Datum bzw. Nummer der Note. */
async function belegTexte(db: Datenbank, z: typeof schema.zahlungen.$inferSelect) {
  if (z.terminId) {
    const [t] = await db
      .select({ beginn: schema.termine.beginn })
      .from(schema.termine)
      .where(and(eq(schema.termine.praxisId, z.praxisId), eq(schema.termine.id, z.terminId)));
    const datum = formatDatum(wienDatum(t?.beginn ?? z.erstelltAm));
    return { bezeichnung: `Honorar Sitzung ${datum}`, text: `Sitzung vom ${datum}` };
  }
  const [n] = await db
    .select({ jahr: schema.honorarnoten.jahr, laufendeNummer: schema.honorarnoten.laufendeNummer })
    .from(schema.honorarnoten)
    .where(
      and(
        eq(schema.honorarnoten.praxisId, z.praxisId),
        eq(schema.honorarnoten.id, z.honorarnoteId ?? ""),
      ),
    );
  const nummer = n ? formatHonorarnoteNummer(n.jahr, n.laufendeNummer) : "";
  return { bezeichnung: `Honorar lt. Honorarnote ${nummer}`, text: `Honorarnote ${nummer}` };
}

export type ParkStand =
  | { status: "offen" }
  | { status: "bezahlt"; beleg: KassierterBeleg }
  | { status: "verworfen" }
  /** Nicht mehr geparkt, aber (noch) kein passender Beleg: offen lassen, nichts vermuten. */
  | { status: "unklar" }
  /** Bei Mollie bezahlt, der Beleg in helloCash fehlt noch (wird beim nächsten Abgleich gebucht). */
  | { status: "belegFehlt"; meldung: string };

/**
 * Kartenzahlung über Mollie abgleichen. Bei „paid“ bucht LUMIVA genau einmal den Beleg in
 * helloCash (Registrierkassenpflicht, § 131b BAO): Wer die Zahlung zuerst sieht, reserviert sie
 * über abgeschlossenAm; scheitert helloCash eindeutig, wird die Reservierung zurückgegeben.
 */
async function mollieAbgleichen(
  db: Datenbank,
  konto: HellocashKonto,
  mollie: MollieKonto,
  zahlung: typeof schema.zahlungen.$inferSelect,
): Promise<ParkStand> {
  const m = await mollieClient(mollie.schluessel).zahlungLaden(zahlung.mollieId ?? "");
  if (!mollieFertig(m.status)) return { status: "offen" };
  if (m.status !== "paid") {
    await db
      .update(schema.zahlungen)
      .set({ status: "fehlgeschlagen", abgeschlossenAm: new Date() })
      .where(and(eq(schema.zahlungen.id, zahlung.id), eq(schema.zahlungen.status, "offen")));
    return { status: "verworfen" };
  }
  // Debitkarte (in Österreich meist): Bankomat; nur eine Kreditkarte als solche buchen.
  const zahlungsart: Zahlungsart = m.kartenart === "credit" ? "Kreditkarte" : "Bankomat";
  const referenz = parkReferenz(zahlung.id);
  const client = hellocashClient(konto.token);
  const [reserviert] = await db
    .update(schema.zahlungen)
    .set({ abgeschlossenAm: new Date() })
    .where(
      and(
        eq(schema.zahlungen.id, zahlung.id),
        eq(schema.zahlungen.status, "offen"),
        isNull(schema.zahlungen.abgeschlossenAm),
      ),
    )
    .returning({ id: schema.zahlungen.id });
  if (!reserviert) {
    // Ein anderer Abgleich bucht gerade, oder helloCash hat vor einer Weile nicht geantwortet.
    // Nach einer Minute nachsehen: Beleg da, dann vermerken; sonst freigeben und neu buchen.
    const [jetzt] = await db
      .select({ am: schema.zahlungen.abgeschlossenAm, status: schema.zahlungen.status })
      .from(schema.zahlungen)
      .where(eq(schema.zahlungen.id, zahlung.id));
    if (jetzt?.status === "offen" && jetzt.am && Date.now() - jetzt.am.getTime() > 60_000) {
      const gefunden = await client.belegZuReferenz({
        ab: wienDatum(zahlung.erstelltAm),
        betragCent: zahlung.betragCent,
        referenz,
      });
      if (gefunden) {
        await alsBezahltVermerken(db, zahlung.praxisId, zahlung.id, zahlung, {
          ...gefunden,
          zahlungsart,
        });
        return { status: "bezahlt", beleg: { ...gefunden, zahlungsart } };
      }
      await db
        .update(schema.zahlungen)
        .set({ abgeschlossenAm: null })
        .where(and(eq(schema.zahlungen.id, zahlung.id), eq(schema.zahlungen.status, "offen")));
    }
    return {
      status: "belegFehlt",
      meldung:
        "Bei Mollie bezahlt. Der Beleg in helloCash wird gerade gebucht; LUMIVA versucht es weiter.",
    };
  }
  const texte = await belegTexte(db, zahlung);
  try {
    const beleg = await client.belegAnlegen({
      ...texte,
      // Referenz, um den Beleg wiederzufinden, falls helloCash nicht antwortet.
      bezeichnung: `${texte.bezeichnung} · ${referenz}`,
      betragCent: zahlung.betragCent,
      steuersatz: konto.steuersatz,
      zahlungsart,
      kassierId: konto.kassierId,
      test: konto.testmodus || mollie.test,
    });
    await alsBezahltVermerken(db, zahlung.praxisId, zahlung.id, zahlung, { ...beleg, zahlungsart });
    return { status: "bezahlt", beleg: { id: beleg.id, nummer: beleg.nummer, zahlungsart } };
  } catch (e) {
    // Eindeutig abgelehnt: Reservierung zurückgeben, beim nächsten Abgleich erneut versuchen.
    // Keine Antwort: helloCash hat den Beleg vielleicht doch; nach einer Minute nachsehen (oben).
    if (!(e instanceof HellocashFehler && e.status === 0))
      await db
        .update(schema.zahlungen)
        .set({ abgeschlossenAm: null })
        .where(eq(schema.zahlungen.id, zahlung.id));
    return {
      status: "belegFehlt",
      meldung: `Bei Mollie bezahlt, aber der Beleg in helloCash fehlt: ${e instanceof Error ? e.message : "unbekannter Fehler"}`,
    };
  }
}

/**
 * Gleicht eine geparkte Zahlung mit helloCash ab: noch geparkt, in der App kassiert (dann als
 * bezahlt vermerken) oder weder noch („unklar“). Ob er in helloCash verworfen wurde, lässt sich
 * nicht sicher erkennen (der Beleg kann auch erst später in der Liste stehen); deshalb bleibt die
 * Zahlung offen, bis jemand sie in LUMIVA zurückzieht. Sonst könnte doppelt kassiert werden.
 */
export async function geparktAbgleichen(
  db: Datenbank,
  konto: HellocashKonto,
  zahlung: typeof schema.zahlungen.$inferSelect,
  mollie: MollieKonto | null = null,
): Promise<ParkStand> {
  if (zahlung.status === "bezahlt" && zahlung.belegId)
    return {
      status: "bezahlt",
      beleg: {
        id: zahlung.belegId,
        nummer: zahlung.belegNummer,
        zahlungsart: zahlung.zahlungsart ?? "Karte",
      },
    };
  if (zahlung.status === "offen" && zahlung.mollieId) {
    if (!mollie) throw new MollieFehler("Mollie ist nicht mehr eingerichtet (Einstellungen).", 0);
    return mollieAbgleichen(db, konto, mollie, zahlung);
  }
  if (zahlung.status !== "offen" || !zahlung.geparktId) return { status: "verworfen" };
  const client = hellocashClient(konto.token);
  if (await client.geparktOffen(zahlung.geparktId)) return { status: "offen" };
  const beleg = await client.belegZuReferenz({
    ab: wienDatum(zahlung.erstelltAm),
    betragCent: zahlung.betragCent,
    referenz: parkReferenz(zahlung.id),
  });
  if (!beleg) return { status: "unklar" };
  await alsBezahltVermerken(db, zahlung.praxisId, zahlung.id, zahlung, beleg);
  return { status: "bezahlt", beleg };
}

/**
 * Zieht offene geparkte Belege zurück (in helloCash verwerfen, hier als nicht bezahlt vermerken),
 * etwa bevor bar kassiert wird. Schon in der App kassiert: Fehler, nicht doppelt kassieren.
 */
export async function geparkteVerwerfen(
  db: Datenbank,
  konto: HellocashKonto,
  zahlungen: (typeof schema.zahlungen.$inferSelect)[],
  mollie: MollieKonto | null = null,
): Promise<void> {
  const client = hellocashClient(konto.token);
  for (const z of zahlungen) {
    // Schon kassiert? Dann nicht ein zweites Mal kassieren.
    const stand = await geparktAbgleichen(db, konto, z, mollie);
    if (stand.status === "bezahlt" || stand.status === "belegFehlt")
      throw new HellocashFehler("Die Zahlung wurde bereits mit Karte kassiert.", 409);
    if (stand.status === "offen" && z.mollieId && mollie) {
      await mollieClient(mollie.schluessel).zahlungAbbrechen(z.mollieId);
      // Zwischen Abfrage und Abbruch bezahlt? Dann gilt die Kartenzahlung.
      const danach = await geparktAbgleichen(db, konto, z, mollie);
      if (danach.status === "bezahlt" || danach.status === "belegFehlt")
        throw new HellocashFehler("Die Zahlung wurde bereits mit Karte kassiert.", 409);
      // Mollie hat nicht abgebrochen (läuft am Gerät gerade): sonst droht doppelt kassiert.
      if (danach.status === "offen")
        throw new MollieFehler(
          "Die Kartenzahlung läuft am Handy noch. Bitte dort in der Mollie-App abbrechen.",
          409,
        );
    }
    if (stand.status === "offen" && z.geparktId) await client.parkVerwerfen(z.geparktId);
    await db
      .update(schema.zahlungen)
      .set({ status: "fehlgeschlagen", abgeschlossenAm: new Date() })
      .where(and(eq(schema.zahlungen.id, z.id), eq(schema.zahlungen.status, "offen")));
  }
}

/**
 * Storniert in helloCash die Belege, mit denen eine Honorarnote selbst bezahlt wurde, und
 * vermerkt das. Sitzungen, die gleich danach kassiert wurden, gehören zum Termin und bleiben.
 * Liefert die Anzahl stornierter Belege.
 */
export async function notenBelegeStornieren(opts: {
  db: Datenbank;
  praxis: Praxis;
  honorarnoteId: string;
  grund: string;
}): Promise<number> {
  const { db, praxis, honorarnoteId, grund } = opts;
  const belege = await db
    .select()
    .from(schema.zahlungen)
    .where(
      and(
        eq(schema.zahlungen.praxisId, praxis.id),
        eq(schema.zahlungen.honorarnoteId, honorarnoteId),
        eq(schema.zahlungen.art, "kasse"),
        eq(schema.zahlungen.status, "bezahlt"),
      ),
    );
  if (belege.length === 0) return 0;
  const konto = await hellocashKontoLaden(db, praxis);
  if (!konto)
    throw new HellocashFehler(
      "Die Note wurde über helloCash kassiert, helloCash ist aber nicht mehr eingerichtet (Einstellungen).",
      0,
    );
  const client = hellocashClient(konto.token);
  for (const b of belege) {
    if (b.belegId) await client.belegStornieren(b.belegId, { kassierId: konto.kassierId, grund });
    await db
      .update(schema.zahlungen)
      .set({ status: "storniert" })
      .where(eq(schema.zahlungen.id, b.id));
  }
  return belege.length;
}
