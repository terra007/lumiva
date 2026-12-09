import { expo } from "@better-auth/expo";
import { type Datenbank, schema } from "@lumiva/db";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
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
        if (!ctx.path.startsWith("/sign-up")) return;
        if (await registrierungMoeglich(db, registrierungOffen)) return;
        throw new APIError("FORBIDDEN", {
          code: REGISTRIERUNG_GESCHLOSSEN,
          message: "Neue Konten legt nur der Betreiber an.",
        });
      }),
    },
    // Fest 12 Stunden ab Anmeldung, ohne Verlängerung: Auch eine gestohlene Sitzung läuft ab.
    session: { expiresIn: 60 * 60 * 12, disableSessionRefresh: true },
    trustedOrigins: ["lumiva://", ...vertrauteHerkuenfte],
    plugins: [
      expo(),
      // Zwei-Faktor-Anmeldung mit Authenticator-App (TOTP) und Wiederherstellungscodes.
      // In LUMIVA Pflicht: ohne sie lässt die API nichts zu (siehe trpc.ts, `angemeldet`).
      twoFactor({ issuer: "LUMIVA" }),
    ],
  });
}

export type Auth = ReturnType<typeof authErstellen>;
