/**
 * Postleitzahlen in Österreich und ihre Orte, erzeugt mit `scripts/plz-erzeugen.mjs` aus dem
 * Verzeichnis von GeoNames (https://www.geonames.org, CC BY 4.0). Je PLZ: [Postort, weitere Orte];
 * der Postort ist leer, wenn er sich nicht eindeutig ableiten lässt.
 * Die Daten liegen in `@lumiva/domain/plz-at.json`, damit Oberflächen sie erst bei Bedarf laden.
 */
export type PlzVerzeichnis = Record<string, string[]>;

/** Orte zu einer vierstelligen PLZ; `postort` nur, wenn er eindeutig ist. */
export function plzNachschlagen(
  verzeichnis: PlzVerzeichnis,
  plz: string,
): { postort: string | null; orte: string[] } {
  const eintrag = /^\d{4}$/.test(plz.trim()) ? verzeichnis[plz.trim()] : undefined;
  if (!eintrag) return { postort: null, orte: [] };
  return { postort: eintrag[0] || null, orte: eintrag.filter(Boolean) };
}
