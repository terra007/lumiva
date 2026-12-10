import { createCaller, nutzerMeldung } from "@lumiva/api";
import { MAX_AUDIO_BYTES } from "@lumiva/api/ki";
import { TRPCError } from "@trpc/server";
import { getHTTPStatusCodeFromError } from "@trpc/server/http";
import { herkuenfte } from "@/server/herkuenfte";
import { kontextAus } from "@/server/lumiva";

const ERLAUBT = new Set(herkuenfte());

/**
 * Schutz vor CSRF. Erlaubt sind:
 * - die eigene Seite (Origin gleich Host), wie bei Server-Aktionen;
 * - die freigegebenen Herkünfte, z. B. die Expo-Webvorschau der App (LUMIVA_HERKUENFTE);
 * - die native App: Sie schickt kein Origin, dafür den Kopf „x-lumiva-app“. Ein Formular auf
 *   fremden Seiten kann keine eigenen Köpfe setzen, und fetch mit eigenem Kopf braucht einen
 *   Preflight, den OPTIONS unten nur freigegebenen Herkünften erlaubt.
 */
function herkunftErlaubt(req: Request): boolean {
  const herkunft = req.headers.get("origin");
  if (herkunft === null) return req.headers.get("x-lumiva-app") === "1";
  if (ERLAUBT.has(herkunft)) return true;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  // „Origin: null“ (z. B. aus einer Sandbox) ist keine Adresse: ablehnen statt abstürzen.
  return !!host && URL.canParse(herkunft) && new URL(herkunft).host === host;
}

/** CORS-Köpfe für freigegebene Herkünfte; diese Route läuft nicht durch den Proxy. */
function corsKoepfe(req: Request): Record<string, string> {
  const herkunft = req.headers.get("origin");
  if (herkunft === null || !ERLAUBT.has(herkunft)) return {};
  return {
    "Access-Control-Allow-Origin": herkunft,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, cookie, x-lumiva-app",
    Vary: "Origin",
  };
}

export function OPTIONS(req: Request) {
  const kopf = corsKoepfe(req);
  return new Response(null, {
    status: "Access-Control-Allow-Origin" in kopf ? 204 : 403,
    headers: kopf,
  });
}

/**
 * Aufnahme hochladen, Doku-Entwurf zurück. Als Route statt Server-Aktion, weil Aufnahmen
 * größer sind als das Limit für Server-Aktionen. Die Aufnahme bleibt nur im Speicher.
 */
export async function POST(req: Request) {
  const antwort = await entwurf(req);
  for (const [k, v] of Object.entries(corsKoepfe(req))) antwort.headers.set(k, v);
  return antwort;
}

async function entwurf(req: Request): Promise<Response> {
  if (!herkunftErlaubt(req)) {
    return Response.json({ fehler: "Anfrage nicht erlaubt." }, { status: 403 });
  }
  // Erst Anmeldung prüfen, dann lesen: Sonst könnte jeder ohne Konto große Anfragen schicken,
  // die vollständig im Speicher landen.
  const kontext = await kontextAus(req.headers);
  if (!kontext.benutzer?.zweiFaktor || !kontext.praxis) {
    return Response.json({ fehler: "Bitte melde dich an." }, { status: 401 });
  }
  // Höchstens so viel lesen wie erlaubt, auch ohne oder mit falscher Längenangabe.
  const grenze = MAX_AUDIO_BYTES + 1024 * 1024;
  if (Number(req.headers.get("content-length") ?? 0) > grenze) {
    return Response.json({ fehler: "Die Aufnahme ist zu lang." }, { status: 413 });
  }
  const inhalt = await begrenztLesen(req, grenze);
  if (!inhalt) return Response.json({ fehler: "Die Aufnahme ist zu lang." }, { status: 413 });
  const daten = await new Response(inhalt, {
    headers: { "content-type": req.headers.get("content-type") ?? "" },
  })
    .formData()
    .catch(() => null);
  if (!daten) return Response.json({ fehler: "Keine Aufnahme erhalten." }, { status: 400 });
  const audio = daten.get("audio");
  if (!(audio instanceof Blob)) {
    return Response.json({ fehler: "Keine Aufnahme erhalten." }, { status: 400 });
  }
  if (audio.size > MAX_AUDIO_BYTES) {
    return Response.json({ fehler: "Die Aufnahme ist zu lang." }, { status: 413 });
  }
  try {
    const { transkript, entwurf } = await createCaller(kontext).ki.entwurf({
      patientId: String(daten.get("patientId") ?? ""),
      art: String(daten.get("art") ?? "verlauf") as "verlauf",
      modus: String(daten.get("modus") ?? "diktat") as "diktat",
      audio: new Uint8Array(await audio.arrayBuffer()),
      mimeType: audio.type || "audio/webm",
    });
    return Response.json({ transkript, entwurf }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof TRPCError) {
      return Response.json({ fehler: nutzerMeldung(e) }, { status: getHTTPStatusCodeFromError(e) });
    }
    throw e;
  }
}

/** Liest den Inhalt der Anfrage, bricht aber ab, sobald er größer als `grenze` Bytes wird. */
async function begrenztLesen(
  req: Request,
  grenze: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!req.body) return new Uint8Array();
  const leser = req.body.getReader();
  const teile: Uint8Array[] = [];
  let groesse = 0;
  for (;;) {
    const { done, value } = await leser.read();
    if (done) break;
    groesse += value.byteLength;
    if (groesse > grenze) {
      await leser.cancel();
      return null;
    }
    teile.push(value);
  }
  const alles = new Uint8Array(groesse);
  let pos = 0;
  for (const t of teile) {
    alles.set(t, pos);
    pos += t.byteLength;
  }
  return alles;
}
