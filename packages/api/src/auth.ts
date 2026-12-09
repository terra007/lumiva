import { expo } from "@better-auth/expo";
import { type Datenbank, schema } from "@lumiva/db";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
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
};

/** Gültigkeit des Links zum Zurücksetzen des Passworts. */
export const PASSWORT_LINK_MINUTEN = 30;

export function authErstellen({
  db,
  secret,
  baseURL,
  vertrauteHerkuenfte = [],
  mailSenden,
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
    session: { expiresIn: 60 * 60 * 12, updateAge: 60 * 60 },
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
