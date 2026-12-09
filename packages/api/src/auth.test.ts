import { createHmac } from "node:crypto";
import { type Datenbank, datenbankVerbinden } from "@lumiva/db";
import { neuerSchluessel } from "@lumiva/db/crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { type Auth, authErstellen, type Mail, registrierungMoeglich } from "./auth";
import { kontextErstellen } from "./kontext";

/** TOTP nach RFC 6238 (SHA-1, 6 Stellen, 30 s), wie jede Authenticator-App. */
function totp(base32: string, zeit = Date.now()): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const z of base32.replace(/=+$/, "").toUpperCase())
    bits += alphabet.indexOf(z).toString(2).padStart(5, "0");
  const schluessel = Buffer.from(bits.match(/.{8}/g)?.map((b) => Number.parseInt(b, 2)) ?? []);
  const zaehler = Buffer.alloc(8);
  zaehler.writeBigUInt64BE(BigInt(Math.floor(zeit / 30_000)));
  const h = createHmac("sha1", schluessel).update(zaehler).digest();
  const o = (h[h.length - 1] ?? 0) & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** Cookies aus einer Antwort für die nächste Anfrage, wie ein Browser. */
function cookies(antwort: Response, bisher = new Headers()): Headers {
  const glas = new Map(
    (bisher.get("cookie") ?? "")
      .split("; ")
      .filter(Boolean)
      .map((c) => c.split("=", 2) as [string, string]),
  );
  for (const zeile of antwort.headers.getSetCookie()) {
    const [paar = "", ...attribute] = zeile.split("; ");
    const [name = "", wert = ""] = paar.split("=", 2);
    if (attribute.some((a) => /^max-age=0$/i.test(a)) || wert === "") glas.delete(name);
    else glas.set(name, wert);
  }
  return new Headers({ cookie: [...glas].map(([n, w]) => `${n}=${w}`).join("; ") });
}

const email = "therapeut@test.at";
const PASSWORT = "altes-passwort-123";
let db: Datenbank;
let auth: Auth;
const mails: Mail[] = [];
let geheimnis = "";
let wiederherstellung: string[] = [];
const hauptschluessel = neuerSchluessel();

beforeAll(async () => {
  db = await datenbankVerbinden({ art: "pglite" });
  auth = authErstellen({
    db,
    secret: "x".repeat(32),
    baseURL: "http://localhost:3000",
    mailSenden: async (m) => {
      mails.push(m);
    },
  });
});

async function anmelden(password: string) {
  const antwort = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
  return { antwort, json: antwort.ok ? await antwort.json() : null, kopf: cookies(antwort) };
}

describe("Anmeldung mit Zwei-Faktor und „Passwort vergessen“", () => {
  it("richtet die Zwei-Faktor-Anmeldung ein; erst danach lässt die API etwas zu", async () => {
    const neu = await auth.api.signUpEmail({
      body: { name: "Mag. Max Muster", email, password: PASSWORT },
      asResponse: true,
    });
    let kopf = cookies(neu);
    const vorher = await kontextErstellen({ db, auth, headers: kopf, hauptschluessel });
    expect(vorher.benutzer?.zweiFaktor).toBe(false);

    const eingerichtet = await auth.api.enableTwoFactor({
      body: { password: PASSWORT },
      headers: kopf,
    });
    if (eingerichtet.method !== "totp") throw new Error("TOTP erwartet");
    geheimnis = new URL(eingerichtet.totpURI).searchParams.get("secret") ?? "";
    wiederherstellung = eingerichtet.backupCodes;
    expect(wiederherstellung.length).toBeGreaterThan(0);
    expect(geheimnis).not.toBe("");

    const falsch = await auth.api.verifyTOTP({
      body: { code: "000000" },
      headers: kopf,
      asResponse: true,
    });
    expect(falsch.ok).toBe(false);

    const richtig = await auth.api.verifyTOTP({
      body: { code: totp(geheimnis) },
      headers: kopf,
      asResponse: true,
    });
    expect(richtig.ok).toBe(true);
    kopf = cookies(richtig, kopf);
    const sitzung = await auth.api.getSession({ headers: kopf });
    expect(sitzung?.user.twoFactorEnabled).toBe(true);
  });

  it("verlangt beim Anmelden den Code, Passwort allein gibt keine Sitzung", async () => {
    const { json, kopf } = await anmelden(PASSWORT);
    expect(json).toMatchObject({ twoFactorRedirect: true });
    expect(await auth.api.getSession({ headers: kopf })).toBeNull();

    const bestaetigt = await auth.api.verifyTOTP({
      body: { code: totp(geheimnis) },
      headers: kopf,
      asResponse: true,
    });
    expect(bestaetigt.ok).toBe(true);
    const sitzung = await auth.api.getSession({ headers: cookies(bestaetigt, kopf) });
    expect(sitzung?.user.email).toBe(email);
  });

  it("lehnt „Diesem Gerät vertrauen“ ab: der Code bleibt bei jeder Anmeldung nötig", async () => {
    const { kopf } = await anmelden(PASSWORT);
    await expect(
      auth.api.verifyTOTP({ body: { code: totp(geheimnis), trustDevice: true }, headers: kopf }),
    ).rejects.toMatchObject({ status: "BAD_REQUEST" });
    expect(await auth.api.getSession({ headers: kopf })).toBeNull();
  });

  it("lässt mit einem Wiederherstellungscode genau einmal hinein", async () => {
    const code = wiederherstellung[0] ?? "";
    const erste = await anmelden(PASSWORT);
    const mitCode = await auth.api.verifyBackupCode({
      body: { code },
      headers: erste.kopf,
      asResponse: true,
    });
    expect(mitCode.ok).toBe(true);

    const zweite = await anmelden(PASSWORT);
    const nochmal = await auth.api.verifyBackupCode({
      body: { code },
      headers: zweite.kopf,
      asResponse: true,
    });
    expect(nochmal.ok).toBe(false);
  });

  it("schickt einen Link per Mail; danach gilt nur das neue Passwort, mit Code", async () => {
    await auth.api.requestPasswordReset({
      body: { email: "niemand@test.at", redirectTo: "http://localhost:3000/passwort-neu" },
    });
    expect(mails).toHaveLength(0);

    await auth.api.requestPasswordReset({
      body: { email, redirectTo: "http://localhost:3000/passwort-neu" },
    });
    expect(mails).toHaveLength(1);
    const mail = mails[0];
    expect(mail?.an).toBe(email);
    const token = mail?.text.match(/\/reset-password\/([\w-]+)\?/)?.[1] ?? "";
    expect(token).not.toBe("");

    await auth.api.resetPassword({ body: { newPassword: "neues-passwort-456", token } });
    await expect(
      auth.api.resetPassword({ body: { newPassword: "drittes-passwort-789", token } }),
    ).rejects.toThrow();

    expect((await anmelden(PASSWORT)).antwort.ok).toBe(false);
    expect((await anmelden("neues-passwort-456")).json).toMatchObject({ twoFactorRedirect: true });
  });

  it("bietet ohne Mailversand kein Zurücksetzen an", async () => {
    const ohne = authErstellen({
      db: await datenbankVerbinden({ art: "pglite" }),
      secret: "x".repeat(32),
      baseURL: "http://localhost:3000",
    });
    await expect(
      ohne.api.requestPasswordReset({
        body: { email, redirectTo: "http://localhost:3000/passwort-neu" },
      }),
    ).rejects.toThrow();
  });

  it("lässt nach dem ersten Konto niemanden mehr registrieren", async () => {
    expect(await registrierungMoeglich(db)).toBe(false);
    // Wie aus dem Browser: über den HTTP-Endpunkt, nicht nur über die Oberfläche.
    const zweites = await auth.handler(
      new Request("http://localhost:3000/api/auth/sign-up/email", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost:3000" },
        body: JSON.stringify({
          name: "Fremder",
          email: "fremder@test.at",
          password: "irgendein-passwort-1",
        }),
      }),
    );
    expect(zweites.status).toBe(403);
    expect(await zweites.json()).toMatchObject({ code: "REGISTRIERUNG_GESCHLOSSEN" });

    // Ausdrücklich offen (nur Tests) oder bei der Ersteinrichtung mit leerer Datenbank.
    expect(await registrierungMoeglich(db, true)).toBe(true);
    expect(await registrierungMoeglich(await datenbankVerbinden({ art: "pglite" }))).toBe(true);
  });
});
