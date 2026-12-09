"use client";
import type { Zahlungsart } from "@lumiva/api";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { euro } from "@/lib/format";
import { type KassierErgebnis, type KassierZiel, kassieren } from "@/server/aktionen";

const ARTEN: { art: Zahlungsart; text: string }[] = [
  { art: "Bar", text: "Bar" },
  { art: "Bankomat", text: "Bankomatkarte" },
  { art: "Kreditkarte", text: "Kreditkarte" },
];

/**
 * „Kassieren“: fragt die Zahlungsart, bucht den Beleg in der Registrierkasse helloCash und zeigt
 * den digitalen Beleg (QR-Code zum Abfotografieren, Link zum Weitergeben).
 * Die Karte zieht die Praxis wie gewohnt am eigenen Terminal durch.
 */
export function Kassieren({
  ziel,
  betragCent,
  text,
}: {
  ziel: KassierZiel;
  betragCent: number;
  /** Beschriftung, z. B. „Erledigt · kassieren 90,00 €“ gleich nach der Sitzung. */
  text?: string;
}) {
  const router = useRouter();
  const [offen, setOffen] = useState(false);
  const [laeuft, setLaeuft] = useState(false);
  const [ergebnis, setErgebnis] = useState<KassierErgebnis | null>(null);

  const schliessen = () => {
    const gebucht = Boolean(ergebnis && !ergebnis.fehler);
    setOffen(false);
    setErgebnis(null);
    if (gebucht) router.refresh();
  };

  return (
    <>
      <button type="button" className="knopf-zweit" onClick={() => setOffen(true)}>
        {text ?? `Kassieren ${euro(betragCent)}`}
      </button>
      {offen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Kassieren"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="karte flex w-full max-w-sm flex-col gap-4">
            <div className="flex items-baseline justify-between">
              <h2 className="karten-titel">Kassieren</h2>
              <span className="font-semibold text-2xl tabular-nums">
                {euro(ergebnis?.betragCent ?? betragCent)}
              </span>
            </div>
            {ergebnis && !ergebnis.fehler ? (
              <Beleg ergebnis={ergebnis} />
            ) : (
              <>
                <p className="text-muted text-sm">
                  Wie zahlt der Patient? Bei Karte zuerst am Terminal bezahlen lassen, dann hier die
                  Karte wählen. LUMIVA bucht den Beleg in helloCash.
                </p>
                <div className="flex flex-col gap-2">
                  {ARTEN.map(({ art, text: beschriftung }) => (
                    <button
                      key={art}
                      type="button"
                      className="knopf"
                      disabled={laeuft}
                      onClick={async () => {
                        setLaeuft(true);
                        setErgebnis(await kassieren(ziel, art));
                        setLaeuft(false);
                      }}
                    >
                      {beschriftung}
                    </button>
                  ))}
                </div>
                {laeuft && <p className="text-muted text-sm">Beleg wird gebucht …</p>}
                {ergebnis?.fehler && (
                  <p role="alert" className="text-red-700 text-sm dark:text-red-300">
                    {ergebnis.fehler}
                  </p>
                )}
              </>
            )}
            <button
              type="button"
              className="knopf-zweit self-end"
              disabled={laeuft}
              onClick={schliessen}
            >
              {ergebnis && !ergebnis.fehler ? "Fertig" : "Abbrechen"}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function Beleg({ ergebnis }: { ergebnis: KassierErgebnis }) {
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      <p className="font-medium">
        Bezahlt ({ergebnis.zahlungsart})
        {ergebnis.belegNummer ? `, Beleg ${ergebnis.belegNummer}` : ""}
      </p>
      {ergebnis.test && (
        <p className="rounded-lg bg-amber-100 px-3 py-1 text-amber-900 text-xs dark:bg-amber-950 dark:text-amber-200">
          Testbeleg: zählt nicht als Umsatz.
        </p>
      )}
      {ergebnis.qr?.startsWith("data:image/") && (
        // Der QR-Code kommt fertig von helloCash (SVG als data-URI).
        // biome-ignore lint/performance/noImgElement: data-URI, nichts zu optimieren
        <img src={ergebnis.qr} alt="QR-Code zum digitalen Beleg" className="size-40 bg-white p-2" />
      )}
      {ergebnis.link && (
        <p className="text-muted text-sm">
          Der Patient scannt den Code oder bekommt{" "}
          <a href={ergebnis.link} target="_blank" rel="noopener noreferrer" className="verweis">
            den Beleg als Link
          </a>{" "}
          (13 Wochen abrufbar).
        </p>
      )}
    </div>
  );
}

/** „Kassieren“ gleich nach der Sitzung; bei laufender Sitzung vorher als erledigt vermerken. */
export function KassierenKnopf({
  terminId,
  betragCent,
  abschliessen,
}: {
  terminId: string;
  betragCent: number;
  abschliessen: boolean;
}) {
  return (
    <Kassieren
      ziel={{ terminId, abschliessen }}
      betragCent={betragCent}
      text={`${abschliessen ? "Erledigt · kassieren" : "Kassieren"} ${euro(betragCent)}`}
    />
  );
}
