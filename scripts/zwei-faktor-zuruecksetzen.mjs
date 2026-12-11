// Schaltet die Zwei-Faktor-Anmeldung eines Benutzers ab, entfernt seine Passkeys (Face ID) und
// beendet alle seine Anmeldungen. Notfall, wenn Handy und Wiederherstellungscodes weg sind:
// Der Passkey auf dem verlorenen Handy darf danach nicht mehr hineinlassen. Beim nächsten Anmelden mit dem
// Passwort muss er sie neu einrichten (in LUMIVA Pflicht).
//
// Aufruf: E-Mail als letztes Argument. Auf dem Server über deploy/ionos/zwei-faktor-zuruecksetzen.sh.
// Lokal: node scripts/zwei-faktor-zuruecksetzen.mjs name@example.at
//
// Datenbank wie in der Web-App: DATABASE_URL, sonst PGlite in $LUMIVA_DATEN/datenbank
// (Standard: .lumiva-daten im Repo).
import path from "node:path";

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
  if (!email.includes("@")) throw new Abbruch("Aufruf: zwei-faktor-zuruecksetzen.mjs <e-mail>");

  const { abfrage, schliessen } = await verbinden();
  try {
    const [benutzer] = await abfrage(`select id from "user" where lower(email) = lower($1)`, [
      email,
    ]);
    if (!benutzer) throw new Abbruch(`Kein Benutzer mit der E-Mail ${email}.`);
    await abfrage(`delete from two_factor where user_id = $1`, [benutzer.id]);
    const passkeys = await abfrage(`delete from passkey where user_id = $1 returning id`, [
      benutzer.id,
    ]);
    await abfrage(
      `update "user" set two_factor_enabled = false, updated_at = now() where id = $1`,
      [benutzer.id],
    );
    const beendet = await abfrage(`delete from session where user_id = $1 returning id`, [
      benutzer.id,
    ]);
    console.log(
      `Zwei-Faktor-Anmeldung für ${email} zurückgesetzt, ${passkeys.length} Passkey(s) entfernt, ${beendet.length} Anmeldung(en) beendet.`,
    );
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
