"use client";
import { type ReactNode, useState } from "react";
import { Feld, PlzOrtFelder } from "@/components/formular";

/**
 * Zeile eines Orts mit Rechnungsadresse. „Löschen“ nimmt sie aus dem Formular; erst „Speichern“
 * löscht Ort und Anschrift. Bis dahin lässt es sich rückgängig machen. Termine an diesem Ort und
 * ausgestellte Honorarnoten bleiben, wie sie sind.
 */
export function OrtZeile({
  name,
  inhaber,
  children,
}: {
  name: string;
  inhaber: boolean;
  children: ReactNode;
}) {
  const [geloescht, setGeloescht] = useState(false);
  if (geloescht)
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line border-dashed p-3 text-sm">
        <span className="text-muted">„{name}“ wird mit „Speichern“ gelöscht.</span>
        <button type="button" className="verweis" onClick={() => setGeloescht(false)}>
          Rückgängig
        </button>
      </div>
    );
  return (
    <div className="grid gap-2 rounded-xl border border-line p-3 sm:grid-cols-[10rem_1fr_5rem_1fr_auto] sm:items-end">
      {children}
      {name && inhaber && (
        <button
          type="button"
          className="knopf-zweit"
          aria-label={`Ort „${name}“ löschen`}
          onClick={() => setGeloescht(true)}
        >
          Löschen
        </button>
      )}
    </div>
  );
}

/** Leere Zeilen für neue Orte, erst auf Knopfdruck; ohne Orte gleich eine. */
export function OrtHinzufuegen({ leer }: { leer: boolean }) {
  const [zeilen, setZeilen] = useState<number[]>(leer ? [0] : []);
  return (
    <>
      {zeilen.map((z) => (
        <div
          key={z}
          className="grid gap-2 rounded-xl border border-line p-3 sm:grid-cols-[10rem_1fr_5rem_1fr] sm:items-end"
        >
          <Feld name="ortName" label="Ort" />
          <Feld name="ortStrasse" label="Straße" />
          <PlzOrtFelder
            className="contents"
            namen={{ plz: "ortPlz", ort: "ortOrt" }}
            ortLabel="Ort laut Anschrift"
          />
        </div>
      ))}
      <button
        type="button"
        className="verweis self-start"
        onClick={() => setZeilen((z) => [...z, z.length])}
      >
        + Ort hinzufügen
      </button>
    </>
  );
}
