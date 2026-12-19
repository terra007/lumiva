"use client";
import { centAusEingabe } from "@lumiva/domain";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { euro } from "@/lib/format";
import {
  geparktStand,
  type KassierErgebnis,
  type KassierZiel,
  kassieren,
  type ParkErgebnis,
  parken,
  parkZurueckziehen,
  terminErledigt,
} from "@/server/aktionen";

/** Seite der Kasse; auf dem Handy öffnet sie die helloCash-App, wenn sie installiert ist. */
const HELLOCASH_URL = "https://myhellocash.com/";

type Schritt =
  | { art: "wahl"; hinweis?: string }
  | {
      art: "geparkt";
      zahlungId: string;
      /** mollie: Zahlung ist schon in der Mollie-App; geparkt: in helloCash unter „Geparkt“. */
      weg?: "mollie" | "geparkt";
      name?: string;
      testLink?: string | null;
      unklar?: boolean;
      /** Bei Mollie bezahlt, der Beleg in helloCash fehlt noch. */
      belegFehlt?: string;
    }
  | { art: "bezahlt"; ergebnis: KassierErgebnis };

/**
 * „Kassieren“ mit der Registrierkasse helloCash, in Web und App gleich aufgebaut:
 * - Karte · Tap to Pay: Mit Mollie erscheint der Betrag gleich in der Mollie-App am Handy; ist
 *   bezahlt, bucht LUMIVA den Beleg in helloCash. Ohne Mollie parkt LUMIVA den Beleg in helloCash,
 *   kassiert wird in der helloCash-App unter „Geparkt“. LUMIVA erkennt beides von selbst.
 * - Bar: Beleg wird gleich gebucht, mit digitalem Beleg (QR-Code, Link).
 * - Später bezahlen (nur gleich nach „Sitzung beendet“): Die Sitzung bleibt offen, z. B. für die Honorarnote.
 */
export function Kassieren({
  ziel,
  betragCent,
  text,
  geparkt = null,
}: {
  ziel: KassierZiel;
  betragCent: number;
  /** Beschriftung, z. B. „Sitzung beendet · kassieren 90,00 €“ gleich nach der Sitzung. */
  text?: string;
  /** Liegt der Beleg schon geparkt in helloCash, geht das Fenster dort weiter. */
  geparkt?: string | null;
}) {
  const [offen, setOffen] = useState(false);
  return (
    <>
      <button type="button" className="knopf-zweit" onClick={() => setOffen(true)}>
        {text ?? (geparkt ? "Kartenzahlung offen" : `Kassieren ${euro(betragCent)}`)}
      </button>
      {offen && (
        <KassierFenster
          ziel={ziel}
          betragCent={betragCent}
          geparkt={geparkt}
          schliessen={() => setOffen(false)}
        />
      )}
    </>
  );
}

/**
 * Knöpfe eines Termins in der Übersicht: „Sitzung beendet“ und gleich danach die Frage, wie bezahlt wird;
 * bei erledigten, offenen Sitzungen „Kassieren“. Ein Baustein für beides, damit das Fenster
 * offen bleibt, wenn die Seite nach „Sitzung beendet“ neu lädt.
 */
export function TerminBezahlen({
  terminId,
  status,
  honorarCent,
  kassierenCent,
  geparkt,
  kasse,
}: {
  terminId: string;
  status: string;
  honorarCent: number;
  /** Was sich kassieren lässt; null, wenn bezahlt, abgerechnet oder ohne Honorar. */
  kassierenCent: number | null;
  geparkt: string | null;
  /** Ob die Praxis helloCash eingerichtet hat. */
  kasse: boolean;
}) {
  const router = useRouter();
  const [offen, setOffen] = useState(false);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string>();
  const betragCent = kassierenCent ?? honorarCent;

  return (
    <span className="inline-flex flex-col gap-1">
      {status === "geplant" ? (
        <button
          type="button"
          className="knopf-zweit"
          disabled={laeuft}
          onClick={async () => {
            setLaeuft(true);
            const e = await terminErledigt(terminId);
            setLaeuft(false);
            if (e?.fehler) return setFehler(e.fehler);
            if (kasse && honorarCent > 0) setOffen(true);
          }}
        >
          {laeuft ? "…" : "Sitzung beendet"}
        </button>
      ) : (
        kasse &&
        kassierenCent !== null && (
          <button type="button" className="knopf-zweit" onClick={() => setOffen(true)}>
            {geparkt ? "Kartenzahlung offen" : `Kassieren ${euro(kassierenCent)}`}
          </button>
        )
      )}
      {fehler && (
        <span role="alert" className="text-red-700 text-xs dark:text-red-300">
          {fehler}
        </span>
      )}
      {offen && (
        <KassierFenster
          ziel={{ terminId }}
          betragCent={betragCent}
          geparkt={geparkt}
          spaeter
          schliessen={() => {
            setOffen(false);
            router.refresh();
          }}
        />
      )}
    </span>
  );
}

function KassierFenster({
  ziel,
  betragCent,
  geparkt,
  spaeter = false,
  schliessen,
}: {
  ziel: KassierZiel;
  betragCent: number;
  geparkt: string | null;
  /** „Später bezahlen“ anbieten statt „Abbrechen“. */
  spaeter?: boolean;
  schliessen: () => void;
}) {
  const router = useRouter();
  const [schritt, setSchritt] = useState<Schritt>(
    geparkt ? { art: "geparkt", zahlungId: geparkt } : { art: "wahl" },
  );
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string>();
  const bezahlt = schritt.art === "bezahlt";
  // Eine Sitzung kassiert den Preis der Sitzungsart, der sich hier noch ändern lässt; eine
  // Honorarnote immer ihren offenen Rest (unveränderlich).
  const sitzung = "terminId" in ziel;
  const [eingabe, setEingabe] = useState((betragCent / 100).toFixed(2).replace(".", ","));
  const gewaehlt = sitzung ? centAusEingabe(eingabe) : betragCent;
  const gueltig = gewaehlt !== null && Number.isFinite(gewaehlt) && gewaehlt > 0;
  const betrag = gueltig ? gewaehlt : betragCent;
  const zielMitBetrag: KassierZiel =
    sitzung && betrag !== betragCent ? { ...ziel, betragCent: betrag } : ziel;

  // Solange der Beleg geparkt ist, alle paar Sekunden nachsehen, ob er in der App kassiert wurde.
  const zahlungId = schritt.art === "geparkt" ? schritt.zahlungId : null;
  useEffect(() => {
    if (!zahlungId) return;
    let aktiv = true;
    const pruefen = async () => {
      const stand = await geparktStand(zahlungId);
      if (!aktiv) return;
      if (stand.fehler) setFehler(stand.fehler);
      else setFehler(undefined);
      if (stand.status && stand.status !== "bezahlt")
        setSchritt((s) =>
          s.art === "geparkt"
            ? {
                ...s,
                weg: stand.art,
                unklar: stand.status === "unklar",
                belegFehlt: stand.status === "belegFehlt" ? stand.meldung : undefined,
              }
            : s,
        );
      if (stand.status === "bezahlt")
        setSchritt({
          art: "bezahlt",
          ergebnis: {
            betragCent: betrag,
            zahlungsart: stand.zahlungsart,
            belegNummer: stand.belegNummer,
          },
        });
      else if (stand.status === "verworfen")
        setSchritt({
          art: "wahl",
          hinweis:
            stand.art === "mollie"
              ? "Die Kartenzahlung wurde abgebrochen oder abgelehnt."
              : "Der Beleg wurde in helloCash verworfen.",
        });
    };
    const takt = setInterval(pruefen, 4000);
    pruefen();
    return () => {
      aktiv = false;
      clearInterval(takt);
    };
  }, [zahlungId, betrag]);

  const fertig = () => {
    schliessen();
    if (bezahlt) router.refresh();
  };

  async function bar() {
    setLaeuft(true);
    setFehler(undefined);
    const e = await kassieren(zielMitBetrag, "Bar");
    setLaeuft(false);
    if (e.fehler) setFehler(e.fehler);
    else setSchritt({ art: "bezahlt", ergebnis: e });
  }

  async function zurueckziehen(id: string) {
    setLaeuft(true);
    setFehler(undefined);
    const e = await parkZurueckziehen(id);
    setLaeuft(false);
    if (e?.fehler) setFehler(e.fehler);
    else
      setSchritt({
        art: "wahl",
        hinweis:
          schritt.art === "geparkt" && schritt.weg === "mollie"
            ? "Die Kartenzahlung wurde abgebrochen."
            : "Der Beleg wurde in helloCash zurückgezogen.",
      });
  }

  async function karte() {
    setLaeuft(true);
    setFehler(undefined);
    const e: ParkErgebnis = await parken(zielMitBetrag);
    setLaeuft(false);
    if (e.fehler !== undefined) setFehler(e.fehler);
    else
      setSchritt({
        art: "geparkt",
        zahlungId: e.zahlungId,
        weg: e.art,
        name: e.name,
        testLink: e.testLink,
      });
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Kassieren"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div className="karte flex w-full max-w-sm flex-col gap-4">
        <div className="flex items-baseline justify-between">
          <h2 className="karten-titel">{bezahlt ? "Bezahlt" : "Wie wird bezahlt?"}</h2>
          <span className="font-semibold text-2xl tabular-nums">
            {euro(bezahlt ? (schritt.ergebnis.betragCent ?? betrag) : betrag)}
          </span>
        </div>

        {schritt.art === "bezahlt" && <Beleg ergebnis={schritt.ergebnis} />}

        {schritt.art === "wahl" && (
          <>
            {schritt.hinweis && <p className="text-muted text-sm">{schritt.hinweis}</p>}
            {sitzung && (
              <label className="etikett">
                Betrag in €
                <input
                  className="eingabe tabular-nums"
                  inputMode="decimal"
                  value={eingabe}
                  onChange={(e) => setEingabe(e.target.value)}
                  aria-invalid={!gueltig}
                />
                <span className="font-normal text-muted text-xs">
                  {!gueltig
                    ? "Bitte einen Betrag wie 90 oder 75,50 eingeben."
                    : betrag !== betragCent
                      ? `Statt ${euro(betragCent)} laut Sitzungsart; gilt auch für die Honorarnote.`
                      : "Preis laut Sitzungsart, hier änderbar."}
                </span>
              </label>
            )}
            <div className="flex flex-col gap-2">
              <button type="button" className="knopf" disabled={laeuft || !gueltig} onClick={karte}>
                Karte · Tap to Pay
              </button>
              <button type="button" className="knopf" disabled={laeuft || !gueltig} onClick={bar}>
                Bar
              </button>
              {spaeter && (
                <button
                  type="button"
                  className="knopf-zweit"
                  disabled={laeuft}
                  onClick={schliessen}
                >
                  Später bezahlen
                </button>
              )}
            </div>
            {laeuft && <p className="text-muted text-sm">Einen Moment …</p>}
          </>
        )}

        {schritt.art === "geparkt" && schritt.weg === "mollie" && (
          <>
            <p className="text-sm">
              Der Betrag ist in der <strong>Mollie-App</strong>
              {schritt.name && schritt.name !== "Tap to Pay" ? <> auf „{schritt.name}“</> : null}.
              Karte oder Handy des Patienten hinten ans Handy halten lassen.
            </p>
            {schritt.testLink && (
              <a
                href={schritt.testLink}
                target="_blank"
                rel="noopener noreferrer"
                className="verweis text-sm"
              >
                Testzahlung: Ergebnis festlegen
              </a>
            )}
            {schritt.belegFehlt ? (
              <p role="alert" className="text-amber-800 text-sm dark:text-amber-200">
                {schritt.belegFehlt}
              </p>
            ) : (
              <p className="flex items-center gap-2 text-muted text-sm" aria-live="polite">
                <span className="size-2 animate-pulse rounded-full bg-akzent" aria-hidden />
                Warte auf die Zahlung …
              </p>
            )}
            {!schritt.belegFehlt && (
              <div className="flex flex-wrap gap-2">
                <button type="button" className="knopf-zweit" disabled={laeuft} onClick={bar}>
                  Doch bar bezahlt
                </button>
                <button
                  type="button"
                  className="knopf-zweit"
                  disabled={laeuft}
                  onClick={() => zurueckziehen(schritt.zahlungId)}
                >
                  Kartenzahlung abbrechen
                </button>
              </div>
            )}
          </>
        )}

        {schritt.art === "geparkt" && !schritt.weg && !fehler && (
          <p className="text-muted text-sm">Einen Moment …</p>
        )}

        {schritt.art === "geparkt" && schritt.weg === "geparkt" && (
          <>
            <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm">
              <li>
                helloCash-App öffnen, unter <strong>Geparkt</strong>{" "}
                {schritt.name ? <>„{schritt.name}“</> : "den Beleg"} wählen.
              </li>
              <li>Mit Karte (Tap to Pay) kassieren und das Handy hinhalten lassen.</li>
            </ol>
            <a
              href={HELLOCASH_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="knopf justify-center"
            >
              helloCash öffnen
            </a>
            {schritt.unklar ? (
              <p role="alert" className="text-amber-800 text-sm dark:text-amber-200">
                Der Beleg ist in helloCash nicht mehr geparkt, aber auch nicht als kassiert zu
                finden. Bitte in helloCash nachsehen. Wurde er verworfen, hier zurückziehen.
              </p>
            ) : (
              <p className="flex items-center gap-2 text-muted text-sm" aria-live="polite">
                <span className="size-2 animate-pulse rounded-full bg-akzent" aria-hidden />
                Warte auf die Zahlung in helloCash …
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="button" className="knopf-zweit" disabled={laeuft} onClick={bar}>
                Doch bar bezahlt
              </button>
              <button
                type="button"
                className="knopf-zweit"
                disabled={laeuft}
                onClick={() => zurueckziehen(schritt.zahlungId)}
              >
                Beleg zurückziehen
              </button>
            </div>
          </>
        )}

        {fehler && (
          <p role="alert" className="text-red-700 text-sm dark:text-red-300">
            {fehler}
          </p>
        )}

        {!(schritt.art === "wahl" && spaeter) && (
          <button type="button" className="knopf-zweit self-end" disabled={laeuft} onClick={fertig}>
            {bezahlt ? "Fertig" : schritt.art === "geparkt" ? "Später nachsehen" : "Abbrechen"}
          </button>
        )}
      </div>
    </div>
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
  geparkt = null,
}: {
  terminId: string;
  betragCent: number;
  abschliessen: boolean;
  geparkt?: string | null;
}) {
  return (
    <Kassieren
      ziel={{ terminId, abschliessen }}
      betragCent={betragCent}
      geparkt={geparkt}
      text={
        geparkt
          ? "Kartenzahlung offen"
          : `${abschliessen ? "Sitzung beendet · kassieren" : "Kassieren"} ${euro(betragCent)}`
      }
    />
  );
}
