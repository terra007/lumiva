// Setzt das Passwort eines Benutzers neu und beendet alle seine Anmeldungen.
// LUMIVA hat (noch) kein „Passwort vergessen“ per E-Mail; das hier ist der Weg für den Betreiber.
//
// Aufruf: E-Mail als letztes Argument, neues Passwort über stdin (nie als Argument, sonst steht es
// in der Prozessliste). Auf dem Server über deploy/ionos/passwort-zuruecksetzen.sh. Lokal:
//   node scripts/passwort-zuruecksetzen.mjs name@example.at < datei-mit-passwort
//
// Datenbank wie in der Web-App: DATABASE_URL, sonst PGlite in $LUMIVA_DATEN/datenbank
// (Standard: .lumiva-daten im Repo).
import path from "node:path";
import { hashPassword } from "better-auth/crypto";

// Wie in packages/api/src/auth.ts (emailAndPassword.minPasswordLength).
const MINDESTLAENGE = 10;

class Abbruch extends Error {}

/** Gemeinsame Schnittstelle für postgres.js und PGlite: SQL mit $1, $2 … → Zeilen. */
async function verbinden() {
  if (process.env.DATABASE_URL) {
    const { default: postgres } = await import("postgres");
    const sql = postgres(process.env.DATABASE_URL, { prepare: false, max: 1 });
    return { abfrage: (text, werte) => sql.unsafe(text, werte), schliessen: () => sql.end() };
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const daten = process.env.LUMIVA_DATEN ?? path.join(import.meta.dirname, "..", ".lumiva-daten");
  const pg = new PGlite(path.join(daten, "datenbank"));
  return {
    abfrage: async (text, werte) => (await pg.query(text, werte)).rows,
    schliessen: () => pg.close(),
  };
}

async function zuruecksetzen() {
  // Als Datei gestartet ist argv[2] die E-Mail, mit `node -e` (Server) argv[1]: also das letzte.
  const email = process.argv.at(-1)?.trim() ?? "";
  if (!email.includes("@")) throw new Abbruch("Aufruf: passwort-zuruecksetzen.mjs <e-mail>");

  let passwort = "";
  for await (const teil of process.stdin) passwort += teil;
  passwort = passwort.replace(/\r?\n$/, "");
  if (passwort.length < MINDESTLAENGE) {
    throw new Abbruch(`Das Passwort braucht mindestens ${MINDESTLAENGE} Zeichen.`);
  }

  const { abfrage, schliessen } = await verbinden();
  try {
    const [benutzer] = await abfrage(`select id from "user" where lower(email) = lower($1)`, [
      email,
    ]);
    if (!benutzer) throw new Abbruch(`Kein Benutzer mit der E-Mail ${email}.`);

    // Dieselbe Hash-Funktion, mit der better-auth beim Anmelden prüft.
    const geaendert = await abfrage(
      `update account set password = $1, updated_at = now()
       where user_id = $2 and provider_id = 'credential' returning id`,
      [await hashPassword(passwort), benutzer.id],
    );
    if (geaendert.length === 0) throw new Abbruch(`${email} hat kein Konto mit Passwort.`);

    // Wer noch mit dem alten Passwort angemeldet ist (Web oder App), wird abgemeldet.
    const beendet = await abfrage(`delete from session where user_id = $1 returning id`, [
      benutzer.id,
    ]);
    console.log(`Passwort für ${email} neu gesetzt, ${beendet.length} Anmeldung(en) beendet.`);
  } finally {
    await schliessen();
  }
}

try {
  await zuruecksetzen();
} catch (fehler) {
  if (!(fehler instanceof Abbruch)) throw fehler;
  console.error(fehler.message);
  process.exitCode = 1;
}
