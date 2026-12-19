import { feiertageImZeitraum } from "./feiertage";
import { tageAddieren } from "./zeit";

/** Höchstens so viele Termine je Serie und höchstens ein Jahr ab dem ersten. */
export const SERIE_MAX_TERMINE = 52;
export const SERIE_MAX_TAGE = 366;

export type SerienEnde = { anzahl: number } | { bis: string };

export type Ausgelassen = { datum: string; grund: string };

/**
 * Tage einer Serie: ab `start` alle `abstandWochen` Wochen, bis `anzahl` Termine stehen oder bis
 * einschließlich `bis`. Mit `auslassen` fallen österreichische Feiertage (Feiertagsruhegesetz 1957,
 * § 7 Arbeitsruhegesetz) und eigene Abwesenheiten weg; bei „nach N Terminen“ kommen dafür
 * entsprechend viele hinten dazu. Der erste Tag bleibt immer, den hat man ja gewählt.
 */
export function serienTage({
  start,
  abstandWochen,
  ende,
  auslassen = true,
  abwesenheiten = [],
}: {
  start: string;
  abstandWochen: number;
  ende: SerienEnde;
  auslassen?: boolean;
  /** Eigene Abwesenheiten, von und bis jeweils einschließlich. */
  abwesenheiten?: { von: string; bis: string; grund: string }[];
}): { tage: string[]; ausgelassen: Ausgelassen[] } {
  const letzterMoeglicher = tageAddieren(start, SERIE_MAX_TAGE - 1);
  const bis =
    "bis" in ende
      ? ende.bis < letzterMoeglicher
        ? ende.bis
        : letzterMoeglicher
      : letzterMoeglicher;
  const anzahl = "anzahl" in ende ? Math.min(ende.anzahl, SERIE_MAX_TERMINE) : SERIE_MAX_TERMINE;
  const feiertage = new Map(feiertageImZeitraum(start, bis).map((f) => [f.datum, f.name]));
  const grund = (tag: string) =>
    feiertage.get(tag) ?? abwesenheiten.find((a) => a.von <= tag && tag <= a.bis)?.grund;

  const tage: string[] = [];
  const ausgelassen: Ausgelassen[] = [];
  for (
    let tag = start;
    tag <= bis && tage.length < anzahl;
    tag = tageAddieren(tag, abstandWochen * 7)
  ) {
    const warum = auslassen && tag !== start ? grund(tag) : undefined;
    if (warum) ausgelassen.push({ datum: tag, grund: warum });
    else tage.push(tag);
  }
  return { tage, ausgelassen };
}
