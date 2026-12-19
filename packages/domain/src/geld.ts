/** Beträge werden immer als ganze Cent gespeichert, nie als Kommazahl. */
export type Cent = number;

const formatter = new Intl.NumberFormat("de-AT", { style: "currency", currency: "EUR" });

export function formatEuro(cent: Cent): string {
  if (!Number.isInteger(cent)) {
    throw new Error(`Betrag muss in ganzen Cent angegeben sein, erhalten: ${cent}`);
  }
  return formatter.format(cent / 100);
}

/** Betrag aus einer Eingabe wie „90“, „45,50“ oder „€ 90,-“ in ganzen Cent; leer = null, ungültig = NaN. */
export function centAusEingabe(text: string): number | null {
  const t = text.trim().replace(/\s|€/g, "").replace(/,-$/, "");
  if (!t) return null;
  if (!/^\d+([.,]\d{1,2})?$/.test(t)) return Number.NaN;
  return Math.round(Number(t.replace(",", ".")) * 100);
}

/**
 * IBAN in Vierergruppen, wie auf Papier üblich (ISO 13616: „AT61 1904 3002 3457 3201“).
 * Gespeichert wird sie ohne Leerzeichen.
 */
export function ibanLesbar(iban: string): string {
  return iban
    .replace(/\s/g, "")
    .toUpperCase()
    .replace(/(.{4})(?=.)/g, "$1 ");
}
