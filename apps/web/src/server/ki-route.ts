import { nutzerMeldung } from "@lumiva/api";
import { TRPCError } from "@trpc/server";
import { getHTTPStatusCodeFromError } from "@trpc/server/http";
import { corsKoepfe, freigegeben } from "@/server/herkuenfte";
import { kontextAus } from "@/server/lumiva";

/**
 * Gemeinsames für die Aufnahme-Routen unter /api/ki (Doku-Entwurf, Aufgaben-Diktat).
 * Routen statt Server-Aktionen, weil Aufnahmen größer sind als deren Limit.
 * Die Aufnahme bleibt nur im Speicher.
 */

const METHODEN = "POST, OPTIONS";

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
  if (freigegeben(herkunft)) return true;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  // „Origin: null“ (z. B. aus einer Sandbox) ist keine Adresse: ablehnen statt abstürzen.
  return !!host && URL.canParse(herkunft) && new URL(herkunft).host === host;
}

export function kiOptions(req: Request) {
  return new Response(null, {
    status: freigegeben(req.headers.get("origin")) ? 204 : 403,
    headers: corsKoepfe(req, METHODEN),
  });
}

type Verarbeiten = (
  kontext: Awaited<ReturnType<typeof kontextAus>>,
  audio: Blob,
  daten: FormData,
) => Promise<unknown>;

/**
 * Prüft Herkunft und Anmeldung, liest höchstens `maxBytes` Aufnahme und ruft `verarbeiten`.
 * Fehler von tRPC werden zur Meldung fürs Formular; CORS-Köpfe für die Expo-Webvorschau.
 */
export async function kiAufnahme(
  req: Request,
  maxBytes: number,
  verarbeiten: Verarbeiten,
): Promise<Response> {
  const antwort = await ausfuehren(req, maxBytes, verarbeiten);
  for (const [k, v] of Object.entries(corsKoepfe(req, METHODEN))) antwort.headers.set(k, v);
  return antwort;
}

async function ausfuehren(
  req: Request,
  maxBytes: number,
  verarbeiten: Verarbeiten,
): Promise<Response> {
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
  const grenze = maxBytes + 1024 * 1024;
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
  const audio = daten?.get("audio");
  if (!daten || !(audio instanceof Blob)) {
    return Response.json({ fehler: "Keine Aufnahme erhalten." }, { status: 400 });
  }
  if (audio.size > maxBytes) {
    return Response.json({ fehler: "Die Aufnahme ist zu lang." }, { status: 413 });
  }
  try {
    const ergebnis = await verarbeiten(kontext, audio, daten);
    return Response.json(ergebnis, { headers: { "Cache-Control": "no-store" } });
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
