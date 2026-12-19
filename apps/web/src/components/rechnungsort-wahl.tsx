import { anschriftText } from "@lumiva/domain";
import { Auswahl } from "@/components/formular";

type Anschrift = { strasse: string; plz: string; ort: string };

/**
 * Rechnungsadresse beim Ausstellen der Honorarnote, nur wenn die Praxis Orte mit eigener Anschrift
 * hat. Ohne Wahl gilt der Ort der Sitzungen (siehe rechnungsanschrift in @lumiva/domain).
 */
export function RechnungsortWahl({
  praxis,
  orte,
}: {
  praxis: Anschrift;
  orte: Record<string, Anschrift>;
}) {
  const eintraege = Object.entries(orte);
  if (eintraege.length === 0) return null;
  return (
    <Auswahl
      name="rechnungsort"
      label="Rechnungsadresse"
      wert=""
      optionen={[
        { wert: "", text: "Nach dem Ort der Sitzungen" },
        ...eintraege.map(([name, a]) => ({ wert: name, text: `${name}: ${anschriftText(a)}` })),
        { wert: "praxis", text: `Praxis: ${anschriftText(praxis)}` },
      ]}
    />
  );
}
