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
import { wienDatum } from "@lumiva/domain";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import {
  type Beleg,
  HellocashFehler,
  hellocashClient,
  type KassierterBeleg,
  type Zahlungsart,
} from "./hellocash";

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

/** Termine, die auf einer gültigen (nicht stornierten) Honorarnote stehen. */
export async function termineAufNote(
  db: Datenbank,
  praxisId: string,
  terminIds: string[],
): Promise<Set<string>> {
  if (terminIds.length === 0) return new Set();
  const zeilen = await db
    .select({ terminId: schema.honorarnotePositionen.terminId })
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
  return new Set(zeilen.map((z) => z.terminId));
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

/** Offene, in helloCash geparkte Zahlungen je Ziel (Termin oder Honorarnote). */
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
        isNotNull(schema.zahlungen.geparktId),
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

export type ParkStand =
  | { status: "offen" }
  | { status: "bezahlt"; beleg: KassierterBeleg }
  | { status: "verworfen" }
  /** Nicht mehr geparkt, aber (noch) kein passender Beleg: offen lassen, nichts vermuten. */
  | { status: "unklar" };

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
): Promise<void> {
  const client = hellocashClient(konto.token);
  for (const z of zahlungen) {
    // Schon in der App kassiert? Dann nicht ein zweites Mal kassieren.
    const stand = await geparktAbgleichen(db, konto, z);
    if (stand.status === "bezahlt")
      throw new HellocashFehler("Die Zahlung wurde in helloCash bereits mit Karte kassiert.", 409);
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
