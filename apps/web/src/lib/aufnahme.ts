"use client";
import { useEffect, useRef, useState } from "react";

function mikrofonAus(stream: MediaStream) {
  for (const spur of stream.getTracks()) spur.stop();
}

export function dauer(sekunden: number) {
  const m = Math.floor(sekunden / 60);
  return `${m}:${String(sekunden % 60).padStart(2, "0")}`;
}

/**
 * Sprachaufnahme im Browser. `fertig` bekommt die Aufnahme nach `beenden()`.
 * Verlässt man die Seite, wird die Aufnahme verworfen und das Mikrofon freigegeben.
 */
export function useAufnahme() {
  const [laeuft, setLaeuft] = useState(false);
  const [sekunden, setSekunden] = useState(0);
  const rekorder = useRef<MediaRecorder | null>(null);

  useEffect(() => {
    if (!laeuft) return;
    const t = setInterval(() => setSekunden((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [laeuft]);

  useEffect(
    () => () => {
      const r = rekorder.current;
      if (!r) return;
      r.onstop = null;
      if (r.state !== "inactive") r.stop();
      mikrofonAus(r.stream);
    },
    [],
  );

  /** Startet die Aufnahme. Gibt eine Fehlermeldung zurück, wenn das Mikrofon fehlt. */
  async function starten(fertig: (audio: Blob) => void): Promise<string | null> {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      return "Kein Zugriff auf das Mikrofon. Bitte im Browser erlauben.";
    }
    const teile: Blob[] = [];
    // 32 kbit/s reichen für Sprache: 50 Minuten sind dann etwa 12 MB.
    const r = new MediaRecorder(stream, { audioBitsPerSecond: 32_000 });
    r.ondataavailable = (e) => teile.push(e.data);
    r.onstop = () => {
      mikrofonAus(stream);
      rekorder.current = null;
      setLaeuft(false);
      fertig(new Blob(teile, { type: r.mimeType }));
    };
    rekorder.current = r;
    r.start(1000);
    setSekunden(0);
    setLaeuft(true);
    return null;
  }

  return { laeuft, sekunden, starten, beenden: () => rekorder.current?.stop() };
}

/**
 * Lädt eine Aufnahme zur KI auf dem eigenen Server hoch (/api/ki/…). Liefert die Antwort oder
 * eine Meldung für den Benutzer; die Routen melden Fehler als `{ fehler }`.
 */
export async function kiHochladen<T>(
  pfad: string,
  daten: FormData,
): Promise<{ ergebnis: T } | { fehler: string }> {
  try {
    const antwort = await fetch(pfad, { method: "POST", body: daten });
    const inhalt = (await antwort.json().catch(() => ({}))) as T & { fehler?: string };
    if (antwort.ok) return { ergebnis: inhalt };
    return {
      fehler:
        inhalt.fehler ??
        (antwort.status === 413
          ? "Die Aufnahme ist zu lang."
          : `Die KI konnte nichts erstellen (Fehler ${antwort.status}).`),
    };
  } catch {
    return { fehler: "Der Server ist nicht erreichbar." };
  }
}
