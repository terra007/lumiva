import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { datenbankVerbinden } from "@lumiva/db";
import { afterAll, describe, expect, it } from "vitest";
import { authErstellen } from "./auth";

// Prüft scripts/passwort-zuruecksetzen.mjs gegen eine echte (PGlite-)Datenbank auf der Platte:
// Nach dem Zurücksetzen nimmt better-auth das neue Passwort an und das alte nicht mehr.
const skript = path.resolve(import.meta.dirname, "../../../scripts/passwort-zuruecksetzen.mjs");
const daten = mkdtempSync(path.join(tmpdir(), "lumiva-passwort-"));
const email = "therapeut@test.at";

async function verbinden() {
  const db = await datenbankVerbinden({ art: "pglite", ordner: path.join(daten, "datenbank") });
  const auth = authErstellen({ db, secret: "x".repeat(32), baseURL: "http://localhost:3000" });
  // PGlite erlaubt nur einen Prozess je Ordner: vor dem Skript schließen.
  const schliessen = () =>
    (db as unknown as { $client: { close(): Promise<void> } }).$client.close();
  return { auth, schliessen };
}

function skriptAusfuehren(passwort: string) {
  return execFileSync(process.execPath, [skript, email], {
    input: passwort,
    env: { ...process.env, DATABASE_URL: "", LUMIVA_DATEN: daten },
    encoding: "utf8",
  });
}

afterAll(() => rmSync(daten, { recursive: true, force: true }));

describe("Passwort zurücksetzen", () => {
  it("setzt ein neues Passwort, das alte gilt nicht mehr", { timeout: 60_000 }, async () => {
    let db = await verbinden();
    await db.auth.api.signUpEmail({
      body: { name: "Mag. Max Muster", email, password: "altes-passwort-123" },
    });
    await db.schliessen();

    expect(() => skriptAusfuehren("kurz")).toThrow();
    expect(skriptAusfuehren("neues-passwort-456\n")).toContain("1 Anmeldung(en) beendet");

    db = await verbinden();
    try {
      const anmelden = (password: string) => db.auth.api.signInEmail({ body: { email, password } });
      await expect(anmelden("altes-passwort-123")).rejects.toThrow();
      await expect(anmelden("neues-passwort-456")).resolves.toMatchObject({ user: { email } });
    } finally {
      await db.schliessen();
    }
  });
});
