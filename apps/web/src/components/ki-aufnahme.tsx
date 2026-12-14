"use client";
import { useRef, useState } from "react";
import { FehlerHinweis } from "@/components/fehler-hinweis";
import { dauer, kiHochladen, useAufnahme } from "@/lib/aufnahme";

/**
 * Aufnahme im Browser, Doku-Entwurf von der KI auf dem eigenen Server.
 * Der Entwurf landet im Feld „inhalt“ des umgebenden Formulars und wird erst mit
 * „Eintrag speichern“ gespeichert. Die Aufnahme verlässt den Browser nur zum eigenen Server.
 */
export function KiAufnahme({
  patientId,
  sitzungErlaubt,
}: {
  patientId: string;
  sitzungErlaubt: boolean;
}) {
  const aufnahme = useAufnahme();
  const [verarbeitung, setVerarbeitung] = useState(false);
  const [modus, setModus] = useState<"diktat" | "sitzung">("diktat");
  const [fehler, setFehler] = useState<string | null>(null);
  const [transkriptSichtbar, setTranskriptSichtbar] = useState(false);
  const wurzel = useRef<HTMLDivElement>(null);
  const zustand = aufnahme.laeuft ? "aufnahme" : verarbeitung ? "verarbeitung" : "bereit";

  async function starten(neuerModus: "diktat" | "sitzung") {
    setFehler(null);
    setModus(neuerModus);
    setFehler(await aufnahme.starten((audio) => void senden(audio, neuerModus)));
  }

  async function senden(audio: Blob, gesendeterModus: "diktat" | "sitzung") {
    setVerarbeitung(true);
    const form = wurzel.current?.closest("form");
    const daten = new FormData();
    daten.set("audio", audio);
    daten.set("patientId", patientId);
    daten.set("modus", gesendeterModus);
    daten.set(
      "art",
      String(form?.querySelector<HTMLSelectElement>("[name=art]")?.value ?? "verlauf"),
    );
    const antwort = await kiHochladen<{ transkript?: string; entwurf?: string }>(
      "/api/ki/entwurf",
      daten,
    );
    if ("fehler" in antwort) setFehler(antwort.fehler);
    else if (!antwort.ergebnis.entwurf) setFehler("Die KI konnte keinen Entwurf erstellen.");
    else {
      const { entwurf, transkript } = antwort.ergebnis;
      const feld = form?.querySelector<HTMLTextAreaElement>("[name=inhalt]");
      if (feld) {
        feld.value = feld.value.trim() ? `${feld.value.trim()}\n\n${entwurf}` : entwurf;
        feld.rows = Math.max(feld.rows, 10);
        feld.focus();
      }
      // Das wörtliche Transkript kommt in ein eigenes Feld und wird mit dem Eintrag gespeichert.
      const transkriptFeld = form?.querySelector<HTMLTextAreaElement>("[name=transkript]");
      if (transkriptFeld && transkript) {
        transkriptFeld.value = transkriptFeld.value.trim()
          ? `${transkriptFeld.value.trim()}\n\n${transkript}`
          : transkript;
        setTranskriptSichtbar(true);
      }
    }
    setVerarbeitung(false);
  }

  return (
    <div
      ref={wurzel}
      className="flex flex-col gap-2 rounded-xl border border-line border-dashed p-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        {zustand === "bereit" && (
          <>
            <button type="button" className="knopf-zweit" onClick={() => starten("diktat")}>
              Diktat aufnehmen
            </button>
            <button
              type="button"
              className="knopf-zweit"
              onClick={() => starten("sitzung")}
              disabled={!sitzungErlaubt}
              title={sitzungErlaubt ? undefined : "Zuerst die Einwilligung des Patienten eintragen"}
            >
              Sitzung aufnehmen
            </button>
          </>
        )}
        {zustand === "aufnahme" && (
          <>
            <span className="flex items-center gap-2 font-medium text-sm">
              <span className="size-2.5 animate-pulse rounded-full bg-red-600" aria-hidden />
              {modus === "diktat" ? "Diktat" : "Sitzung"} läuft · {dauer(aufnahme.sekunden)}
            </span>
            <button type="button" className="knopf" onClick={aufnahme.beenden}>
              Beenden und Entwurf erstellen
            </button>
          </>
        )}
        {zustand === "verarbeitung" && (
          <span className="text-muted text-sm" role="status">
            Die KI schreibt den Entwurf … das kann ein bis zwei Minuten dauern.
          </span>
        )}
      </div>
      <p className="text-muted text-xs">
        KI auf deinem eigenen Server. Die Aufnahme wird nicht gespeichert, nur dein geprüfter
        Eintrag und das Transkript, wenn du es nicht leerst.
        {!sitzungErlaubt &&
          " Sitzungen aufnehmen geht erst mit eingetragener Einwilligung (unter „Kostenzuschuss und Einwilligung“)."}
      </p>
      <FehlerHinweis text={fehler} />
      <label className={transkriptSichtbar ? "etikett" : "hidden"}>
        Transkript (wörtlich, wird mitgespeichert)
        <textarea name="transkript" rows={6} className="eingabe font-normal" />
      </label>
    </div>
  );
}
