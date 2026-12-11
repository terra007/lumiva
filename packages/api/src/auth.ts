import { expo } from "@better-auth/expo";
import { passkey } from "@better-auth/passkey";
import { type Datenbank, schema } from "@lumiva/db";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { twoFactor } from "better-auth/plugins";

/** Eine E-Mail an einen Benutzer. Nur Text, nie Gesundheitsdaten. */
export type Mail = { an: string; betreff: string; text: string };
export type MailSenden = (mail: Mail) => Promise<void>;

export type AuthOptionen = {
  db: Datenbank;
  secret: string;
  baseURL: string;
  /** Zusätzliche erlaubte Herkünfte, z. B. die App ("lumiva://") oder die Expo-Webvorschau. */
  vertrauteHerkuenfte?: string[];
  /** Versand für „Passwort vergessen“. Ohne ihn gibt es kein Zurücksetzen per E-Mail. */
  mailSenden?: MailSenden;
  /** Konten frei anlegen lassen (Tests, Entwicklung). Sonst nur das allererste Konto. */
  registrierungOffen?: boolean;
};

/** Meldung, wenn jemand ein Konto anlegen will, obwohl die Registrierung geschlossen ist. */
export const REGISTRIERUNG_GESCHLOSSEN = "REGISTRIERUNG_GESCHLOSSEN";

/**
 * Darf gerade jemand ein Konto anlegen? Nur bei der Ersteinrichtung eines Servers (noch kein
 * Konto vorhanden) oder wenn ausdrücklich offen. Sonst gibt es keine Registrierung von außen.
 */
export async function registrierungMoeglich(db: Datenbank, offen = false): Promise<boolean> {
  if (offen) return true;
  const [vorhanden] = await db.select({ id: schema.user.id }).from(schema.user).limit(1);
  return !vorhanden;
}

/** Meldung, wenn jemand ohne Zwei-Faktor-Anmeldung einen Passkey hinzufügen will. */
export const ZWEI_FAKTOR_FUER_PASSKEY = "ZWEI_FAKTOR_FUER_PASSKEY";

const PASSKEY_HINZUFUEGEN = new Set([
  "/passkey/generate-register-options",
  "/passkey/verify-registration",
]);

/** Gültigkeit des Links zum Zurücksetzen des Passworts. */
export const PASSWORT_LINK_MINUTEN = 30;

export function authErstellen({
  db,
  secret,
  baseURL,
  vertrauteHerkuenfte = [],
  mailSenden,
  registrierungOffen = false,
}: AuthOptionen) {
  const adresse = new URL(baseURL);
  return betterAuth({
    appName: "LUMIVA",
    secret,
    baseURL,
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
        twoFactor: schema.twoFactor,
        passkey: schema.passkey,
      },
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      // Wer das Passwort zurücksetzt, meldet alle anderen Geräte ab.
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: PASSWORT_LINK_MINUTEN * 60,
      sendResetPassword: mailSenden
        ? async ({ user, url }) =>
            mailSenden({
              an: user.email,
              betreff: "LUMIVA: Passwort zurücksetzen",
              text: [
                `Hallo ${user.name},`,
                "",
                "für dein LUMIVA-Konto wurde ein neues Passwort angefordert. Über diesen Link",
                `legst du es fest (gültig ${PASSWORT_LINK_MINUTEN} Minuten, nur einmal):`,
                "",
                url,
                "",
                "Warst du das nicht, ignoriere diese E-Mail. Dein Passwort bleibt dann, wie es ist.",
                "Die Zwei-Faktor-Anmeldung bleibt in jedem Fall eingeschaltet.",
              ].join("\n"),
            })
        : undefined,
    },
    hooks: {
      // Serverseitig, nicht nur in der Oberfläche: Auch ein direkter API-Aufruf legt kein Konto an.
      before: createAuthMiddleware(async (ctx) => {
        // „Diesem Gerät vertrauen“ würde den Zwei-Faktor-Code 30 Tage lang abschalten (rollierend).
        // Die Oberfläche bietet es nicht an; auch ein direkter Aufruf soll es nicht können.
        if (ctx.path.startsWith("/two-factor/") && ctx.body?.trustDevice) {
          throw new APIError("BAD_REQUEST", {
            message: "Der Zwei-Faktor-Code ist bei jeder Anmeldung nötig.",
          });
        }
        // Passkeys nur mit eingerichteter Zwei-Faktor-Anmeldung: Sonst könnte jemand, der nur das
        // Passwort kennt, sich in der Lücke (vor dem Einrichten, nach „Auf neues Handy umziehen“
        // oder nach dem Zurücksetzen) einen bleibenden Zugang ohne Code anlegen.
        if (PASSKEY_HINZUFUEGEN.has(ctx.path)) {
          const sitzung = await getSessionFromCtx(ctx);
          if (sitzung && !sitzung.user.twoFactorEnabled) {
            throw new APIError("FORBIDDEN", {
              code: ZWEI_FAKTOR_FUER_PASSKEY,
              message: "Richte zuerst die Zwei-Faktor-Anmeldung ein.",
            });
          }
        }
        if (!ctx.path.startsWith("/sign-up")) return;
        if (await registrierungMoeglich(db, registrierungOffen)) return;
        throw new APIError("FORBIDDEN", {
          code: REGISTRIERUNG_GESCHLOSSEN,
          message: "Neue Konten legt nur der Betreiber an.",
        });
      }),
    },
    // Fest 12 Stunden ab Anmeldung, ohne Verlängerung: Auch eine gestohlene Sitzung läuft ab.
    session: {
      expiresIn: 60 * 60 * 12,
      disableSessionRefresh: true,
      // Als „frisch“ gilt eine Anmeldung nur 10 Minuten lang. Nur dann lässt sich ein Passkey
      // hinzufügen: Wer eine ältere Sitzung stiehlt, kann sich so keinen eigenen Zugang anlegen.
      freshAge: 10 * 60,
    },
    trustedOrigins: ["lumiva://", ...vertrauteHerkuenfte],
    plugins: [
      expo(),
      // Zwei-Faktor-Anmeldung mit Authenticator-App (TOTP) und Wiederherstellungscodes.
      // In LUMIVA Pflicht: ohne sie lässt die API nichts zu (siehe trpc.ts, `angemeldet`).
      twoFactor({ issuer: "LUMIVA" }),
      // Anmelden mit Face ID, Touch ID oder Windows Hello. Das Gerät muss den Benutzer selbst
      // prüfen (userVerification „required“, vom Server nachgeprüft); der Passkey ist damit
      // für sich schon zwei Faktoren: Besitz des Geräts und Gesicht oder Gerätecode
      // (NIST SP 800-63B, Abschnitt 5.1.9, mehrfaktorielle kryptografische Authentifizierung).
      // Deshalb verlangt better-auth nach dem Passkey keinen Zwei-Faktor-Code mehr.
      passkey({
        rpID: adresse.hostname,
        rpName: "LUMIVA",
        origin: adresse.origin,
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        // Bezeichnung für die Liste in den Einstellungen. Nicht vom Browser als `name` übergeben:
        // Den nimmt das Plugin auch als Kontonamen im Schlüsselbund.
        registration: {
          afterVerification: ({ ctx }) => ({ name: geraetName(ctx.headers?.get("user-agent")) }),
        },
      }),
    ],
  });
}

export type Auth = ReturnType<typeof authErstellen>;

/** Grobe Bezeichnung eines Geräts aus dem User-Agent, nur zur Unterscheidung in der Liste. */
export function geraetName(userAgent: string | null | undefined): string {
  const ua = userAgent ?? "";
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Macintosh/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows";
  return "Gerät";
}
