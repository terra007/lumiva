import type { ReactNode } from "react";
import { AktionsKnopf, Formular } from "@/components/formular";
import { Kassieren } from "@/components/kassieren";
import { BezahltAbzeichen } from "@/components/noten-status";
import { RechnungsortWahl } from "@/components/rechnungsort-wahl";
import { datumIso, euro, formatDatum } from "@/lib/format";
import { honorarnoteAusstellen } from "@/server/aktionen";

type Anschrift = { strasse: string; plz: string; ort: string };
type Sitzung = {
  id: string;
  beginn: Date;
  bezeichnung: string;
  honorarCent: number;
  bezahltAm: string | null;
};

/**
 * Erledigte Sitzungen ohne Honorarnote, je Sitzung ein Knopf „Honorarnote“: Nach jeder Sitzung
 * eine eigene Note, wie auf dem Honorarnotenvordruck. Die Rechnungsadresse gilt für den Knopf,
 * der gedrückt wird. Ohne `darfAusstellen` (Assistenz) nur die Liste.
 */
export function SitzungenAbrechnen({
  patientId,
  sitzungen,
  praxis,
  darfAusstellen,
  zusatz,
}: {
  patientId: string;
  sitzungen: Sitzung[];
  praxis: Anschrift & { ortAnschriften: Record<string, Anschrift> };
  darfAusstellen: boolean;
  /** Weiteres je Zeile, z. B. „Kassieren“. */
  zusatz?: (t: Sitzung) => ReactNode;
}) {
  const liste = (
    <ul className="flex flex-col gap-2 text-sm">
      {sitzungen.map((t) => (
        <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="tabular-nums">{formatDatum(datumIso(t.beginn))}</span>
          <span className="flex-1 text-muted">{t.bezeichnung}</span>
          {t.bezahltAm && <BezahltAbzeichen />}
          <span className="tabular-nums">{euro(t.honorarCent)}</span>
          {zusatz?.(t)}
          {darfAusstellen && (
            <button
              type="submit"
              name="terminIds"
              value={t.id}
              className="knopf-zweit"
              aria-label={`Honorarnote für ${formatDatum(datumIso(t.beginn))} ausstellen`}
            >
              Honorarnote
            </button>
          )}
        </li>
      ))}
    </ul>
  );
  if (!darfAusstellen) return liste;
  return (
    <Formular
      aktion={honorarnoteAusstellen}
      erfolg="Honorarnote ausgestellt"
      className="flex flex-col gap-3"
    >
      <input type="hidden" name="patientId" value={patientId} />
      <RechnungsortWahl praxis={praxis} orte={praxis.ortAnschriften} />
      {liste}
    </Formular>
  );
}

/**
 * Honorarnote eines einzelnen Termins, z. B. im Kalender gleich nach „Sitzung beendet“: ausstellen,
 * oder die schon ausgestellte öffnen und, wenn noch offen, über die Note kassieren.
 */
export function TerminHonorarnote({
  termin,
  darfAusstellen,
  kasse,
}: {
  termin: {
    id: string;
    patientId: string;
    abrechenbar: boolean;
    honorarnote: { id: string; nummer: string; offenCent: number } | null;
  };
  darfAusstellen: boolean;
  kasse: boolean;
}) {
  const note = termin.honorarnote;
  if (note)
    return (
      <span className="flex flex-wrap items-center gap-2">
        {darfAusstellen ? (
          <a
            href={`/honorarnoten/${note.id}/pdf`}
            target="_blank"
            rel="noopener"
            className="verweis text-sm tabular-nums"
          >
            Honorarnote {note.nummer}
          </a>
        ) : (
          <span className="text-muted text-sm tabular-nums">Honorarnote {note.nummer}</span>
        )}
        {kasse && note.offenCent > 0 && (
          <Kassieren ziel={{ honorarnoteId: note.id }} betragCent={note.offenCent} />
        )}
      </span>
    );
  if (!termin.abrechenbar || !darfAusstellen) return null;
  return (
    <AktionsKnopf
      aktion={honorarnoteAusstellen}
      felder={{ patientId: termin.patientId, terminIds: termin.id }}
      text="Honorarnote ausstellen"
    />
  );
}
