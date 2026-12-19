// Erzeugt packages/domain/src/plz-at.json aus dem Postleitzahlenverzeichnis von GeoNames.
// Quelle: https://download.geonames.org/export/zip/AT.zip (CC BY 4.0, https://www.geonames.org)
// Aufruf: node scripts/plz-erzeugen.mjs <Pfad zu AT.txt>
// Ergebnis je PLZ: [Postort, weitere Orte …]; Postort leer, wenn er nicht eindeutig ist.
import { readFileSync, writeFileSync } from "node:fs";

const datei = process.argv[2];
if (!datei) throw new Error("Pfad zu AT.txt fehlt");
/** @type {Map<string, {orte: string[], gemeinden: Map<string, number>}>} */
const plz = new Map();
for (const zeile of readFileSync(datei, "utf8").split("\n")) {
  const [land, code, ort, , , , , gemeinde] = zeile.split("\t");
  if (land !== "AT" || !/^\d{4}$/.test(code ?? "") || !ort) continue;
  const e = plz.get(code) ?? { orte: [], gemeinden: new Map() };
  // In Wien, Graz und Klagenfurt ist der Postort die Stadt, nicht der Bezirk
  // („Wien, Favoriten“, „Graz,01.Bez.:Innere Stadt“).
  const name = (ort.split(",")[0] ?? ort).trim();
  if (!e.orte.includes(name)) e.orte.push(name);
  if (gemeinde) e.gemeinden.set(gemeinde, (e.gemeinden.get(gemeinde) ?? 0) + 1);
  plz.set(code, e);
}
const ergebnis = {};
for (const code of [...plz.keys()].sort()) {
  const { orte, gemeinden } = plz.get(code);
  // Zuerst der Ort, der wie die häufigste Gemeinde heißt (meist der Postort), dann alphabetisch.
  // „Klagenfurt“ passt zur Gemeinde „Klagenfurt am Wörthersee“, „Villach-Lind“ zu „Villach“.
  const haupt = [...gemeinden.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(
      ([g]) =>
        orte.find((o) => o === g) ??
        orte.find((o) => g.startsWith(`${o} `)) ??
        (orte.some((o) => o.startsWith(`${g}-`)) ? g : undefined),
    )
    .find(Boolean);
  const rest = orte.filter((o) => o !== haupt).sort((a, b) => a.localeCompare(b, "de"));
  // Erster Eintrag: der Postort; leer, wenn er sich nicht sicher ableiten lässt.
  ergebnis[code] = haupt ? [haupt, ...rest] : rest.length === 1 ? rest : ["", ...rest];
}
writeFileSync(
  new URL("../packages/domain/src/plz-at.json", import.meta.url),
  `${JSON.stringify(ergebnis)}\n`,
);
console.log(`${Object.keys(ergebnis).length} Postleitzahlen`);
