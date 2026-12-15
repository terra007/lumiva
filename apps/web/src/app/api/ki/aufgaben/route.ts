import { createCaller } from "@lumiva/api";
import { MAX_AUFGABEN_AUDIO_BYTES } from "@lumiva/api/ki";
import { kiAufnahme, kiOptions } from "@/server/ki-route";

export const OPTIONS = kiOptions;

/** Diktat hochladen, Aufgaben-Vorschläge zurück. Gespeichert wird hier nichts. */
export function POST(req: Request) {
  return kiAufnahme(req, MAX_AUFGABEN_AUDIO_BYTES, async (kontext, audio) =>
    createCaller(kontext).ki.aufgaben({
      audio: new Uint8Array(await audio.arrayBuffer()),
      mimeType: audio.type || "audio/webm",
    }),
  );
}
