import { expoClient } from "@better-auth/expo/client";
import { twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { apiUrl } from "./api-url";

export const authClient = createAuthClient({
  baseURL: apiUrl(),
  // Im Browser übernimmt der Browser die Cookies; am Handy liegen sie verschlüsselt im SecureStore.
  plugins:
    Platform.OS === "web"
      ? [twoFactorClient()]
      : [
          expoClient({ scheme: "lumiva", storagePrefix: "lumiva", storage: SecureStore }),
          twoFactorClient(),
        ],
});

/** Cookie-Kopfzeile für API-Aufrufe aus der nativen App. Im Browser leer. */
export function sitzungsCookie(): string {
  if (Platform.OS === "web") return "";
  const client = authClient as unknown as { getCookie?: () => string };
  return client.getCookie?.() ?? "";
}

/**
 * Anfrage an den LUMIVA-Server mit Anmeldung. Im Browser schickt er Cookie und Origin selbst;
 * die native App schickt das Cookie als Kopf und „x-lumiva-app“ statt Origin (Schutz vor CSRF,
 * siehe apps/web/src/server/herkuenfte.ts).
 */
export function apiFetch(pfad: string, init: RequestInit = {}): Promise<Response> {
  const kopf = new Headers(init.headers);
  if (Platform.OS !== "web") {
    kopf.set("x-lumiva-app", "1");
    const cookie = sitzungsCookie();
    if (cookie) kopf.set("cookie", cookie);
  }
  const url = pfad.startsWith("http") ? pfad : `${apiUrl()}${pfad}`;
  return fetch(url, { ...init, headers: kopf, credentials: "include" });
}

/** Fehler von better-auth als deutsche Meldung, wie in der Web-App. */
export function authFehler(error: { code?: string; status: number }): string {
  if (error.status === 429) return "Zu viele Versuche. Bitte warte eine Minute.";
  switch (error.code) {
    case "INVALID_EMAIL_OR_PASSWORD":
      return "E-Mail oder Passwort stimmt nicht.";
    case "INVALID_CODE":
      return "Der Code stimmt nicht. Nimm den aktuellen Code aus der App.";
    case "INVALID_BACKUP_CODE":
      return "Dieser Wiederherstellungscode stimmt nicht oder wurde schon verwendet.";
    case "ACCOUNT_TEMPORARILY_LOCKED":
      return "Zu viele falsche Codes. Die Anmeldung ist für 15 Minuten gesperrt.";
    case "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE":
    case "INVALID_TWO_FACTOR_COOKIE":
      return "Die Anmeldung ist abgelaufen. Bitte gib E-Mail und Passwort noch einmal ein.";
    default:
      return "Anmeldung fehlgeschlagen.";
  }
}
