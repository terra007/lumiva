import { formatDatum, formatEuro, TRAEGER_NAME, wienZeit } from "@lumiva/domain";

export { formatDatum, formatDatumLang, wienDatum } from "@lumiva/domain";
export const euro = (cent: number) => formatEuro(cent).replace(/ /g, " ");
export const uhrzeit = (d: Date) => wienZeit(d);

export const STATUS: Record<string, string> = {
  geplant: "Geplant",
  erledigt: "Erledigt",
  abgesagt: "Abgesagt",
  nicht_erschienen: "Nicht erschienen",
};

export const TRAEGER = TRAEGER_NAME;

export function hinweisText(h: { art: string; verbleibendeSitzungen?: number }): string {
  switch (h.art) {
    case "aerztliche-bestaetigung-fehlt":
      return "Ärztliche Bestätigung fehlt";
    case "bewilligung-fehlt":
      return "Bewilligung der Kasse fehlt";
    case "bewilligung-bald-noetig":
      return `Bewilligung in ${h.verbleibendeSitzungen} Sitzung(en) nötig`;
    case "regeln-selbst-pruefen":
      return "Kostenzuschuss-Regeln selbst prüfen";
    default:
      return h.art;
  }
}

/** Verständliche Meldung für Fehler der API. */
export function fehlerText(e: unknown): string {
  const code = (e as { data?: { code?: string } })?.data?.code;
  if (code === "PRECONDITION_FAILED") return "Richte zuerst deine Praxis in der Web-App ein.";
  if (code === "UNAUTHORIZED") return "Bitte melde dich erneut an.";
  if (e instanceof Error && /fetch|network/i.test(e.message))
    return "Der LUMIVA-Server ist nicht erreichbar.";
  return e instanceof Error ? e.message : "Etwas ist schiefgelaufen.";
}

const WOCHENTAGE = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
export const WOCHENTAGE_LANG = [
  "Montag",
  "Dienstag",
  "Mittwoch",
  "Donnerstag",
  "Freitag",
  "Samstag",
  "Sonntag",
];

/** Wochentag eines Datums „JJJJ-MM-TT“, 0 = Montag. */
export function wochentag(datum: string): number {
  return (new Date(`${datum}T12:00:00Z`).getUTCDay() + 6) % 7;
}

/** „Mo, 14.12.2026“. */
export function datumMitTag(datum: string): string {
  return `${WOCHENTAGE[wochentag(datum)]}, ${formatDatum(datum)}`;
}

/** Uhrzeit aus einer Eingabe wie „9:30“, „09.30“ oder „0930“ als „09:30“, sonst null. */
export function uhrzeitAus(text: string): string | null {
  const m = /^(\d{1,2})[:.]?(\d{2})$/.exec(text.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

/** Betrag aus einer Eingabe wie „90“ oder „45,50“ in ganzen Cent; leer = null, ungültig = NaN. */
export function centAus(text: string): number | null {
  const t = text.trim().replace(/\s|€/g, "");
  if (!t) return null;
  if (!/^\d+([.,]\d{1,2})?$/.test(t)) return Number.NaN;
  return Math.round(Number(t.replace(",", ".")) * 100);
}
