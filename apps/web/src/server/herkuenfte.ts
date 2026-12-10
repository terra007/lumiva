/** Herkünfte, die die API mit Anmeldung aufrufen dürfen, z. B. die Expo-Webvorschau der App. */
export function herkuenfte(): string[] {
  return (process.env.LUMIVA_HERKUENFTE ?? "http://localhost:8081")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

const ERLAUBT = new Set(herkuenfte());

/** Ist die Herkunft (Origin-Kopf) eine der freigegebenen? */
export function freigegeben(herkunft: string | null): herkunft is string {
  return herkunft !== null && ERLAUBT.has(herkunft);
}

/**
 * CORS-Köpfe mit Anmeldung für freigegebene Herkünfte, sonst keine. Für den Proxy (/api) und
 * die Diktat-Route, die wegen großer Aufnahmen nicht durch den Proxy läuft.
 */
export function corsKoepfe(req: Request, methoden: string): Record<string, string> {
  const herkunft = req.headers.get("origin");
  if (!freigegeben(herkunft)) return {};
  return {
    "Access-Control-Allow-Origin": herkunft,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Methods": methoden,
    "Access-Control-Allow-Headers":
      "content-type, trpc-accept, x-trpc-source, cookie, expo-origin, x-lumiva-app",
    Vary: "Origin",
  };
}
