/** Ein Zeitraum wie ein Termin: Beginn eingeschlossen, Ende ausgeschlossen. */
export type Zeitraum = { beginn: Date; ende: Date };

/** Überschneiden sich zwei Zeiträume? Endet einer, wenn der andere beginnt, ist das keine Überschneidung. */
export function ueberschneiden(a: Zeitraum, b: Zeitraum): boolean {
  return a.beginn < b.ende && b.beginn < a.ende;
}

/**
 * Bestehende Termine, die sich mit mindestens einem der neuen überschneiden, nach Beginn sortiert.
 * Dient der Warnung vor Doppelbuchungen beim Anlegen oder Verschieben.
 */
export function ueberschneidungen<T extends Zeitraum>(neu: Zeitraum[], bestehend: T[]): T[] {
  return bestehend
    .filter((b) => neu.some((n) => ueberschneiden(n, b)))
    .sort((a, b) => a.beginn.getTime() - b.beginn.getTime());
}

/**
 * Spalten für die Darstellung im Kalender: Überschneiden sich Termine, stehen sie nebeneinander.
 * `spalte` ist die eigene Spalte, `spalten` die Zahl der Spalten in der Gruppe.
 */
export function nebeneinander<T extends Zeitraum>(
  termine: T[],
): (T & { spalte: number; spalten: number })[] {
  const sortiert = [...termine].sort(
    (a, b) => a.beginn.getTime() - b.beginn.getTime() || b.ende.getTime() - a.ende.getTime(),
  );
  const ergebnis: (T & { spalte: number; spalten: number })[] = [];
  let gruppe: (T & { spalte: number; spalten: number })[] = [];
  let spaltenEnde: number[] = [];
  const abschliessen = () => {
    for (const g of gruppe) g.spalten = spaltenEnde.length;
    ergebnis.push(...gruppe);
    gruppe = [];
    spaltenEnde = [];
  };
  for (const termin of sortiert) {
    const beginn = termin.beginn.getTime();
    if (gruppe.length > 0 && beginn >= Math.max(...spaltenEnde)) abschliessen();
    let spalte = spaltenEnde.findIndex((ende) => ende <= beginn);
    if (spalte < 0) spalte = spaltenEnde.length;
    spaltenEnde[spalte] = termin.ende.getTime();
    gruppe.push({ ...termin, spalte, spalten: 0 });
  }
  abschliessen();
  return ergebnis;
}
