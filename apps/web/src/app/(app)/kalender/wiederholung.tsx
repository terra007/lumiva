"use client";
import { useState } from "react";

/**
 * „Wiederholen“ beim neuen Termin: Rhythmus, Ende nach Anzahl oder an einem Tag, und ob Feiertage
 * und eigene Abwesenheiten wegfallen. Die Felder erscheinen erst, wenn wiederholt wird.
 */
export function WiederholungFelder({ datum }: { datum: string }) {
  const [abstand, setAbstand] = useState("0");
  const [ende, setEnde] = useState<"anzahl" | "bis">("anzahl");
  return (
    <fieldset className="flex flex-col gap-3">
      <label className="etikett">
        Wiederholen
        <select
          name="abstand"
          value={abstand}
          onChange={(e) => setAbstand(e.target.value)}
          className="eingabe"
        >
          <option value="0">Einmalig</option>
          <option value="1">Jede Woche</option>
          <option value="2">Alle 2 Wochen</option>
          <option value="3">Alle 3 Wochen</option>
          <option value="4">Alle 4 Wochen</option>
        </select>
      </label>
      {abstand !== "0" && (
        <div className="flex flex-col gap-3 rounded-xl border border-line p-3">
          <span className="font-medium text-sm">Endet</span>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="ende"
              value="anzahl"
              checked={ende === "anzahl"}
              onChange={() => setEnde("anzahl")}
            />
            nach
            <input
              name="anzahl"
              type="number"
              min={2}
              max={52}
              defaultValue={10}
              aria-label="Anzahl der Termine"
              className="eingabe w-20 tabular-nums"
              disabled={ende !== "anzahl"}
              required
            />
            Terminen
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="ende"
              value="bis"
              checked={ende === "bis"}
              onChange={() => setEnde("bis")}
            />
            am
            <input
              name="bis"
              type="date"
              min={datum}
              aria-label="Letzter möglicher Tag"
              className="eingabe"
              disabled={ende !== "bis"}
              required
            />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="auslassen" value="ja" defaultChecked />
            Feiertage und eigene Abwesenheiten auslassen
          </label>
        </div>
      )}
    </fieldset>
  );
}
