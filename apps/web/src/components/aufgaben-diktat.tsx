"use client";
import { startTransition, useActionState, useEffect, useState } from "react";
import { FehlerHinweis } from "@/components/fehler-hinweis";
import { Zeichen } from "@/components/zeichen";
import { dauer, kiHochladen, useAufnahme } from "@/lib/aufnahme";
import { aufgabenUebernehmen } from "@/server/aktionen";

type Vorschlag = { schluessel: number; titel: string; faelligAm: string | null };

let naechsterSchluessel = 0;

/**
 * Aufgaben diktieren: Die KI auf dem eigenen Server schreibt mit, fasst zusammen und teilt in
 * einzelne Aufgaben. Die Vorschläge lassen sich ändern oder streichen und werden erst mit
 * „Übernehmen“ gespeichert. Die Aufnahme verlässt den Browser nur zum eigenen Server.
 */
export function AufgabenDiktat() {
  const aufnahme = useAufnahme();
  const [verarbeitung, setVerarbeitung] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [vorschlaege, setVorschlaege] = useState<Vorschlag[]>([]);
  const [ergebnis, uebernehmen, speichert] = useActionState(aufgabenUebernehmen, null);

  // Nach dem Speichern sind die Vorschläge erledigt und verschwinden.
  useEffect(() => {
    if (ergebnis?.ok) setVorschlaege([]);
  }, [ergebnis]);

  async function senden(audio: Blob) {
    setVerarbeitung(true);
    const daten = new FormData();
    daten.set("audio", audio);
    const antwort = await kiHochladen<{ aufgaben?: Omit<Vorschlag, "schluessel">[] }>(
      "/api/ki/aufgaben",
      daten,
    );
    if ("fehler" in antwort) setFehler(antwort.fehler);
    else {
      const neu = antwort.ergebnis.aufgaben ?? [];
      setVorschlaege((alt) => [
        ...alt,
        ...neu.map((a) => ({ ...a, schluessel: naechsterSchluessel++ })),
      ]);
    }
    setVerarbeitung(false);
  }

  async function starten() {
    setFehler(null);
    setFehler(await aufnahme.starten((audio) => void senden(audio)));
  }

  const aendern = (schluessel: number, teil: Partial<Vorschlag>) =>
    setVorschlaege((alt) => alt.map((v) => (v.schluessel === schluessel ? { ...v, ...teil } : v)));

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        {aufnahme.laeuft ? (
          <>
            <span className="flex items-center gap-2 font-medium text-sm" role="status">
              <span className="size-2.5 animate-pulse rounded-full bg-red-600" aria-hidden />
              Diktat läuft · {dauer(aufnahme.sekunden)}
            </span>
            <button type="button" className="knopf" onClick={aufnahme.beenden}>
              Fertig
            </button>
          </>
        ) : verarbeitung ? (
          <span className="text-muted text-sm" role="status">
            Die KI fasst zusammen … einen Moment.
          </span>
        ) : (
          <button type="button" className="knopf flex items-center gap-2" onClick={starten}>
            <Zeichen name="mikrofon" />
            Aufgaben diktieren
          </button>
        )}
        <span className="text-muted text-xs">
          Einfach sprechen, z. B. „Morgen Frau Huber zurückrufen und bis Freitag den Befund
          schicken“. KI auf deinem eigenen Server, die Aufnahme wird nicht gespeichert.
        </span>
      </div>
      <FehlerHinweis text={fehler} />
      {vorschlaege.length > 0 && (
        <form
          aria-label="Vorschläge aus dem Diktat"
          className="flex flex-col gap-2 rounded-xl border border-line border-dashed p-3"
          onSubmit={(e) => {
            e.preventDefault();
            const daten = new FormData(e.currentTarget);
            startTransition(() => uebernehmen(daten));
          }}
        >
          <p className="font-medium text-sm">Vorschläge der KI: prüfen, ändern, übernehmen</p>
          <ul className="flex flex-col gap-2">
            {vorschlaege.map((v, i) => (
              <li key={v.schluessel} className="flex flex-wrap items-center gap-2">
                <input
                  name="titel"
                  aria-label={`Aufgabe ${i + 1}`}
                  value={v.titel}
                  maxLength={200}
                  required
                  onChange={(e) => aendern(v.schluessel, { titel: e.target.value })}
                  className="eingabe min-w-60 flex-1"
                />
                <input
                  name="faelligAm"
                  type="date"
                  aria-label={`Fällig am, Aufgabe ${i + 1}`}
                  value={v.faelligAm ?? ""}
                  onChange={(e) => aendern(v.schluessel, { faelligAm: e.target.value || null })}
                  className="eingabe w-auto"
                />
                <button
                  type="button"
                  className="rounded-md px-1.5 py-1 text-muted text-xs transition hover:bg-line/50 hover:text-foreground"
                  onClick={() =>
                    setVorschlaege((alt) => alt.filter((x) => x.schluessel !== v.schluessel))
                  }
                >
                  Streichen
                </button>
              </li>
            ))}
          </ul>
          <FehlerHinweis text={ergebnis?.fehler ?? null} />
          <div className="flex gap-2">
            <button type="submit" className="knopf" disabled={speichert}>
              {speichert
                ? "Einen Moment …"
                : vorschlaege.length === 1
                  ? "Aufgabe übernehmen"
                  : `${vorschlaege.length} Aufgaben übernehmen`}
            </button>
            <button type="button" className="knopf-zweit" onClick={() => setVorschlaege([])}>
              Verwerfen
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
