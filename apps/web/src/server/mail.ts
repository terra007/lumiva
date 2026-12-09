import "server-only";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { MailSenden } from "@lumiva/api";
import nodemailer from "nodemailer";

/**
 * Versand für „Passwort vergessen“, nach Umgebung:
 * - LUMIVA_SMTP_HOST gesetzt: über diesen SMTP-Server (z. B. ein IONOS-Postfach).
 * - LUMIVA_MAIL_ORDNER gesetzt (Tests): jede Mail als Textdatei in diesen Ordner.
 * - Entwicklung ohne beides: als Textdatei unter <daten>/mails.
 * - Produktion ohne SMTP: kein Versand; „Passwort vergessen“ ist dann ausgeblendet.
 * Mails enthalten nie Gesundheitsdaten, nur Name und Link.
 */
export function mailVersand(daten: string): MailSenden | undefined {
  const env = process.env;
  if (env.LUMIVA_SMTP_HOST) {
    const port = Number(env.LUMIVA_SMTP_PORT ?? 465);
    const transport = nodemailer.createTransport({
      host: env.LUMIVA_SMTP_HOST,
      port,
      // 465: TLS von Anfang an; 587: STARTTLS, verpflichtend.
      secure: port === 465,
      requireTLS: port !== 465,
      auth: env.LUMIVA_SMTP_BENUTZER
        ? { user: env.LUMIVA_SMTP_BENUTZER, pass: env.LUMIVA_SMTP_PASSWORT ?? "" }
        : undefined,
    });
    // || statt ??: docker-compose setzt eine leere Angabe, wenn MAIL_ABSENDER fehlt.
    const absender = env.LUMIVA_MAIL_ABSENDER || env.LUMIVA_SMTP_BENUTZER;
    return async ({ an, betreff, text }) => {
      await transport.sendMail({ from: `LUMIVA <${absender}>`, to: an, subject: betreff, text });
    };
  }
  const ordner =
    env.LUMIVA_MAIL_ORDNER ??
    (env.NODE_ENV !== "production" ? path.join(daten, "mails") : undefined);
  if (!ordner) return undefined;
  return async ({ an, betreff, text }) => {
    await mkdir(ordner, { recursive: true });
    const datei = path.join(ordner, `${Date.now()}-${an.replace(/[^\w.@-]/g, "_")}.txt`);
    await writeFile(datei, `An: ${an}\nBetreff: ${betreff}\n\n${text}\n`, { mode: 0o600 });
  };
}
