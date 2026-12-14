import { createCaller } from "@lumiva/api";
import { MAX_AUDIO_BYTES } from "@lumiva/api/ki";
import { kiAufnahme, kiOptions } from "@/server/ki-route";

export const OPTIONS = kiOptions;

/** Aufnahme hochladen, Doku-Entwurf zurück. */
export function POST(req: Request) {
  return kiAufnahme(req, MAX_AUDIO_BYTES, async (kontext, audio, daten) =>
    createCaller(kontext).ki.entwurf({
      patientId: String(daten.get("patientId") ?? ""),
      art: String(daten.get("art") ?? "verlauf") as "verlauf",
      modus: String(daten.get("modus") ?? "diktat") as "diktat",
      audio: new Uint8Array(await audio.arrayBuffer()),
      mimeType: audio.type || "audio/webm",
    }),
  );
}
