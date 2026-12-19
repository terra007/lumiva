"use server";
import { nutzerMeldung, type Zahlungsart } from "@lumiva/api";
import { formatDatum, wienDatum, wienZeit, wienZuDate, type Zeitraum } from "@lumiva/domain";
import { TRPCError } from "@trpc/server";
import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { api } from "./lumiva";

/** `warnung`: nichts gespeichert, das Formular bietet „Trotzdem …“ an (sendet trotz=ja). */
export type Ergebnis = {
  ok?: boolean;
  fehler?: string;
  warnung?: string;
  /** Nach Erfolg: Hinweis unter dem Formular, z. B. ausgelassene Tage einer Serie. */
  hinweis?: string;
} | null;

const FELDNAMEN: Record<string, string> = {
  vorname: "Vorname",
  nachname: "Nachname",
  geburtsdatum: "Geburtsdatum",
  svNummer: "Sozialversicherungsnummer",
  name: "Name",
  strasse: "Straße",
  plz: "PLZ",
  ort: "Ort",
  email: "E-Mail",
  iban: "IBAN",
  inhalt: "Text",
  diagnoseIcd10: "Diagnose",
  titel: "Titel",
  terminIds: "Termine",
  haendlerCode: "Händlercode",
  code: "Kopplungscode",
  von: "Von",
  bis: "Bis",
  art: "Art",
  notiz: "Notiz",
};

function fehlertext(e: unknown): string | null {
  if (e instanceof TRPCError) {
    if (e.cause instanceof ZodError) {
      const erstes = e.cause.issues[0];
      const feld = erstes?.path[0]
        ? (FELDNAMEN[String(erstes.path[0])] ?? String(erstes.path[0]))
        : "Eingabe";
      return `${feld}: ${erstes?.message ?? "ungültig"}`;
    }
    return nutzerMeldung(e);
  }
  return null;
}

/**
 * Führt eine Änderung aus und übersetzt erwartbare Fehler in eine Meldung fürs Formular.
 * `warnung` prüft das Ergebnis: Liefert sie einen Text, wurde nichts geändert und das Formular warnt.
 */
async function ausfuehren<T>(
  fn: () => Promise<T>,
  warnung?: (ergebnis: T) => string | undefined,
  hinweis?: (ergebnis: T) => string | undefined,
): Promise<Ergebnis> {
  let ergebnis: T;
  try {
    ergebnis = await fn();
  } catch (e) {
    // Umleitungen von Next.js weiterreichen, alles andere als Meldung im Formular zeigen,
    // damit die Eingaben auch bei unerwarteten Fehlern erhalten bleiben.
    unstable_rethrow(e);
    return { fehler: fehlertext(e) ?? "Etwas ist schiefgelaufen. Bitte versuche es erneut." };
  }
  const text = warnung?.(ergebnis);
  if (text) return { warnung: text };
  revalidatePath("/", "layout");
  return { ok: true, hinweis: hinweis?.(ergebnis) };
}

const s = (d: FormData, k: string) => String(d.get(k) ?? "").trim();
const optional = (d: FormData, k: string) => s(d, k) || undefined;
const anschrift = (d: FormData) => ({
  strasse: s(d, "strasse"),
  plz: s(d, "plz"),
  ort: s(d, "ort"),
});
const cent = (d: FormData, k: string) => Math.round(Number(s(d, k).replace(",", ".")) * 100);

// Praxis

export async function praxisAnlegen(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  const r = await ausfuehren(async () =>
    (await api()).praxis.anlegen({
      name: s(d, "name"),
      ...anschrift(d),
      telefon: optional(d, "telefon"),
      email: s(d, "email"),
      iban: s(d, "iban"),
      berufsbezeichnung: optional(d, "berufsbezeichnung"),
      behandlungsmethode: optional(d, "behandlungsmethode"),
    }),
  );
  if (r?.ok) redirect("/");
  return r;
}

export async function praxisSpeichern(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  return ausfuehren(async () =>
    (await api()).praxis.speichern({
      name: s(d, "name"),
      ...anschrift(d),
      telefon: optional(d, "telefon"),
      email: s(d, "email"),
      iban: s(d, "iban"),
      berufsbezeichnung: optional(d, "berufsbezeichnung"),
      behandlungsmethode: optional(d, "behandlungsmethode"),
      stempel: s(d, "stempel"),
      stempelName: s(d, "stempelName"),
    }),
  );
}

/** Unterschrift (PNG als Base64, schon freigestellt) für neue Honorarnoten. */
export async function unterschriftSpeichern(png: string): Promise<Ergebnis> {
  return ausfuehren(async () => (await api()).praxis.unterschriftSpeichern({ png }));
}

export async function unterschriftEntfernen(): Promise<Ergebnis> {
  return ausfuehren(async () => (await api()).praxis.unterschriftEntfernen());
}

export async function orteSpeichern(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  return ausfuehren(async () =>
    (await api()).praxis.orteSpeichern({
      // Je Zeile Name und Anschrift; Zeilen ohne Namen fallen weg.
      orte: d
        .getAll("ortName")
        .map((name, i) => ({
          name: String(name).trim(),
          strasse: String(d.getAll("ortStrasse")[i] ?? "").trim(),
          plz: String(d.getAll("ortPlz")[i] ?? "").trim(),
          ort: String(d.getAll("ortOrt")[i] ?? "").trim(),
        }))
        .filter((o) => o.name),
    }),
  );
}

export async function sitzungsartSpeichern(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  return ausfuehren(async () =>
    (await api()).praxis.sitzungsartSpeichern({
      id: optional(d, "id"),
      name: s(d, "name"),
      dauerMinuten: Number(s(d, "dauerMinuten")),
      honorarCent: cent(d, "honorar"),
      aktiv: d.get("aktiv") !== "nein",
    }),
  );
}

export async function sitzungsartLoeschen(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  return ausfuehren(async () => (await api()).praxis.sitzungsartLoeschen({ id: s(d, "id") }));
}

// Patienten

function stammdaten(d: FormData) {
  return {
    vorname: s(d, "vorname"),
    nachname: s(d, "nachname"),
    geburtsdatum: s(d, "geburtsdatum"),
    svNummer: s(d, "svNummer"),
    versicherungstraeger: s(d, "versicherungstraeger") as "oegk",
    kontakt: { telefon: s(d, "telefon"), email: s(d, "email"), ...anschrift(d) },
  };
}

export async function patientAnlegen(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  let id = "";
  const r = await ausfuehren(async () => {
    id = (await (await api()).patienten.anlegen(stammdaten(d))).id;
  });
  if (r?.ok) redirect(`/patienten/${id}`);
  return r;
}

export async function patientBearbeiten(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  const id = s(d, "id");
  const r = await ausfuehren(async () =>
    (await api()).patienten.bearbeiten({ id, ...stammdaten(d) }),
  );
  if (r?.ok) redirect(`/patienten/${id}`);
  return r;
}

/** Antrag auf Zuschuss heute gestellt: Die Erinnerung in Akte und Startseite verschwindet. */
export async function zuschussAntragGestellt(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  return ausfuehren(async () =>
    (await api()).patienten.zuschussAntragGestellt({ id: s(d, "id"), am: wienDatum(new Date()) }),
  );
}

export async function patientStatus(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  return ausfuehren(async () =>
    (await api()).patienten.status({ id: s(d, "id"), status: s(d, "status") as "aktiv" }),
  );
}

// Termine

/** „Überschneidet sich mit einem Termin am 14.12.2026, 09:00–09:50.“ Nur Zeiten, keine Namen. */
function ueberschneidungsText(termine: Zeitraum[]): string {
  const zeit = (t: Zeitraum) =>
    `${formatDatum(wienDatum(t.beginn))}, ${wienZeit(t.beginn)}–${wienZeit(t.ende)}`;
  const gezeigt = termine.slice(0, 3).map(zeit).join("; ");
  const rest = termine.length > 3 ? ` und ${termine.length - 3} weiteren` : "";
  return termine.length === 1
    ? `Überschneidet sich mit einem Termin am ${gezeigt}.`
    : `Überschneidet sich mit ${termine.length} Terminen: ${gezeigt}${rest}.`;
}

/**
 * Speichert mit Prüfung auf Überschneidungen. Gibt es welche, wird nichts gespeichert und das
 * Formular warnt; „Trotzdem …“ sendet trotz=ja und speichert ohne Prüfung.
 */
function mitUeberschneidungsPruefung<T extends { ueberschneidungen: Zeitraum[] }>(
  d: FormData,
  fn: (pruefen: boolean) => Promise<T>,
  hinweis?: (ergebnis: T) => string | undefined,
): Promise<Ergebnis> {
  return ausfuehren(
    () => fn(s(d, "trotz") !== "ja"),
    ({ ueberschneidungen }) =>
      ueberschneidungen.length > 0 ? ueberschneidungsText(ueberschneidungen) : undefined,
    hinweis,
  );
}

export async function terminAnlegen(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  if (!s(d, "datum") || !s(d, "uhrzeit")) return { fehler: "Bitte Datum und Uhrzeit angeben." };
  // Abstand 0 = einmalig; sonst endet die Serie nach „anzahl“ Terminen oder am Tag „bis“.
  const abstand = Number(s(d, "abstand") || "0");
  const bisDatum = abstand > 0 && s(d, "ende") === "bis" ? optional(d, "bis") : undefined;
  return mitUeberschneidungsPruefung(
    d,
    async (pruefen) =>
      (await api()).termine.anlegen({
        patientId: s(d, "patientId"),
        sitzungsartId: s(d, "sitzungsartId"),
        beginn: wienZuDate(s(d, "datum"), s(d, "uhrzeit")),
        anzahl: abstand > 0 && !bisDatum ? Number(s(d, "anzahl") || "1") : 1,
        abstandWochen: Math.max(abstand, 1),
        bis: bisDatum,
        auslassen: s(d, "auslassen") === "ja",
        ort: optional(d, "ort"),
        pruefen,
      }),
    ({ anzahl, ausgelassen }) =>
      ausgelassen.length > 0
        ? `${anzahl} Termine angelegt. Ausgelassen: ${ausgelassen
            .map((a) => `${formatDatum(a.datum)} (${a.grund})`)
            .join(", ")}.`
        : undefined,
  );
}

export async function terminStatus(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  return ausfuehren(async () =>
    (await api()).termine.status({
      id: s(d, "id"),
      status: s(d, "status") as "erledigt",
      ausfallhonorarCent: s(d, "ausfallhonorar") ? cent(d, "ausfallhonorar") : null,
    }),
  );
}

export async function terminVerschieben(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  return mitUeberschneidungsPruefung(d, async (pruefen) =>
    (await api()).termine.verschieben({
      id: s(d, "id"),
      beginn: wienZuDate(s(d, "datum"), s(d, "uhrzeit")),
      pruefen,
    }),
  );
}

export async function terminOrt(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  return ausfuehren(async () =>
    (await api()).termine.ort({ id: s(d, "id"), ort: optional(d, "ort") ?? null }),
  );
}

export async function terminLoeschen(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  const zurueck = s(d, "zurueck");
  const r = await ausfuehren(async () =>
    (await api()).termine.loeschen({ id: s(d, "id"), ganzeSerie: s(d, "serie") === "ja" }),
  );
  if (r?.ok && zurueck) redirect(zurueck);
  return r;
}

// Dokumentation

export async function dokuAnlegen(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  return ausfuehren(async () =>
    (await api()).doku.anlegen({
      patientId: s(d, "patientId"),
      terminId: optional(d, "terminId"),
      art: s(d, "art") as "verlauf",
      inhalt: s(d, "inhalt"),
      diagnoseIcd10: d
        .getAll("diagnoseIcd10")
        .map(String)
        .filter((c) => c.trim()),
    }),
  );
}

export async function dokuBearbeiten(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  return ausfuehren(async () =>
    (await api()).doku.bearbeiten({ id: s(d, "id"), inhalt: s(d, "text") }),
  );
}

export async function dokuLoeschen(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  return ausfuehren(async () => (await api()).doku.loeschen({ id: s(d, "id") }));
}

export async function dokuWiederherstellen(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  return ausfuehren(async () => (await api()).doku.wiederherstellen({ id: s(d, "id") }));
}

// Honorarnoten

export async function honorarnoteAusstellen(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  return ausfuehren(async () =>
    (await api()).honorarnoten.ausstellen({
      patientId: s(d, "patientId"),
      terminIds: d.getAll("terminIds").map(String),
      rechnungsort: optional(d, "rechnungsort"),
    }),
  );
}

export async function honorarnoteStornieren(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  return ausfuehren(async () => (await api()).honorarnoten.stornieren({ id: s(d, "id") }));
}

// Zahlungen (Registrierkasse helloCash)

export async function kasseSpeichern(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  const kassier = s(d, "kassierId");
  return ausfuehren(async () =>
    (await api()).zahlungen.speichern({
      token: optional(d, "token"),
      kassierId: kassier ? Number(kassier) : null,
      steuersatz: Number(s(d, "steuersatz") || "0"),
      testmodus: d.get("testmodus") === "on",
    }),
  );
}

export async function kasseTrennen(_: Ergebnis): Promise<Ergebnis> {
  return ausfuehren(async () => (await api()).zahlungen.trennen());
}

export type KassierZiel =
  | { honorarnoteId: string }
  /** betragCent: beim Kassieren geändert, sonst gilt der Preis der Sitzungsart. */
  | { terminId: string; abschliessen?: boolean; betragCent?: number };

export type KassierErgebnis = {
  fehler?: string;
  betragCent?: number;
  zahlungsart?: string;
  belegNummer?: string | null;
  link?: string | null;
  qr?: string | null;
  test?: boolean;
};

/**
 * Bucht den Beleg in helloCash. Kein revalidatePath: Das Fenster mit dem Beleg soll stehen
 * bleiben; die Oberfläche lädt beim Schließen selbst neu (router.refresh).
 */
export async function kassieren(
  ziel: KassierZiel,
  zahlungsart: Zahlungsart,
): Promise<KassierErgebnis> {
  try {
    return await (await api()).zahlungen.kassieren({ ...ziel, zahlungsart });
  } catch (e) {
    unstable_rethrow(e);
    return { fehler: fehlertext(e) ?? "Etwas ist schiefgelaufen. Bitte versuche es erneut." };
  }
}

export type ParkErgebnis =
  | { fehler: string }
  | {
      fehler?: undefined;
      zahlungId: string;
      name: string;
      betragCent: number;
      /** mollie: Zahlung ist schon auf dem Gerät; geparkt: in der helloCash-App unter „Geparkt“. */
      art: "mollie" | "geparkt";
      testLink: string | null;
    };

/**
 * Karte mit Tap to Pay: mit Mollie erscheint die Zahlung gleich auf dem Gerät; sonst wird der Beleg
 * in helloCash geparkt, zum Kassieren in der helloCash-App.
 */
export async function parken(ziel: KassierZiel): Promise<ParkErgebnis> {
  try {
    return await (await api()).zahlungen.parken(ziel);
  } catch (e) {
    unstable_rethrow(e);
    return { fehler: fehlertext(e) ?? "Etwas ist schiefgelaufen. Bitte versuche es erneut." };
  }
}

type KartenArt = { art: "mollie" | "geparkt"; fehler?: undefined };
export type ParkStand =
  | (KartenArt & { status: "offen" | "verworfen" | "unklar" })
  | (KartenArt & { status: "bezahlt"; zahlungsart: string; belegNummer: string | null })
  | (KartenArt & { status: "belegFehlt"; meldung: string })
  | { status?: undefined; fehler: string };

/** Ob die Kartenzahlung (Mollie oder geparkter Beleg) schon kassiert oder abgebrochen wurde. */
export async function geparktStand(zahlungId: string): Promise<ParkStand> {
  try {
    const stand = await (await api()).zahlungen.geparkt({ zahlungId });
    const { art } = stand;
    if (stand.status === "bezahlt")
      return {
        art,
        status: "bezahlt",
        zahlungsart: stand.zahlungsart,
        belegNummer: stand.belegNummer,
      };
    if (stand.status === "belegFehlt") return { art, status: "belegFehlt", meldung: stand.meldung };
    return { art, status: stand.status };
  } catch (e) {
    unstable_rethrow(e);
    return { fehler: fehlertext(e) ?? "helloCash ist gerade nicht erreichbar." };
  }
}

/** Kartenzahlung zurückziehen (bei Mollie abbrechen, in helloCash verwerfen); die Sitzung ist wieder offen. */
export async function parkZurueckziehen(zahlungId: string): Promise<Ergebnis> {
  return ausfuehren(async () => (await api()).zahlungen.parkZurueckziehen({ zahlungId }));
}

/** „Sitzung beendet“ ohne Formular, für den Ablauf „Sitzung beendet → wie wird bezahlt?“. */
export async function terminErledigt(id: string): Promise<Ergebnis> {
  return ausfuehren(async () => (await api()).termine.status({ id, status: "erledigt" }));
}

// Aufgaben

export async function aufgabeAnlegen(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  return ausfuehren(async () =>
    (await api()).aufgaben.anlegen({
      titel: s(d, "titel"),
      faelligAm: optional(d, "faelligAm"),
      patientId: optional(d, "patientId"),
    }),
  );
}

export async function aufgabeErledigen(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  return ausfuehren(async () =>
    (await api()).aufgaben.erledigen({ id: s(d, "id"), erledigt: s(d, "erledigt") === "ja" }),
  );
}

export async function aufgabeLoeschen(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  return ausfuehren(async () => (await api()).aufgaben.loeschen({ id: s(d, "id") }));
}

// Abwesenheiten

export async function abwesenheitAnlegen(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  return ausfuehren(async () =>
    (await api()).abwesenheiten.anlegen({
      von: s(d, "von"),
      bis: s(d, "bis") || s(d, "von"),
      art: s(d, "art") as "urlaub",
      notiz: optional(d, "notiz"),
    }),
  );
}

export async function abwesenheitLoeschen(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  return ausfuehren(async () => (await api()).abwesenheiten.loeschen({ id: s(d, "id") }));
}

/** Tap to Pay über Mollie einrichten: Schlüssel prüfen und speichern, Gerät wählen. */
export async function mollieSpeichern(_: Ergebnis, d: FormData): Promise<Ergebnis> {
  return ausfuehren(
    async () =>
      (await api()).zahlungen.mollieSpeichern({
        schluessel: optional(d, "schluessel"),
        terminalId: optional(d, "terminalId"),
      }),
    (r) =>
      r.gewaehlt
        ? undefined
        : r.geraete === 0
          ? "Gespeichert. Mollie meldet noch kein Gerät: Mollie-App am Handy installieren, anmelden und Tap to Pay aktivieren, dann noch einmal speichern."
          : "Gespeichert. Bitte noch das Gerät für Tap to Pay wählen.",
  );
}

export async function mollieTrennen(_: Ergebnis): Promise<Ergebnis> {
  return ausfuehren(async () => (await api()).zahlungen.mollieTrennen());
}
