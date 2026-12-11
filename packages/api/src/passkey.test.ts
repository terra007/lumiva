import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { type Datenbank, datenbankVerbinden, schema } from "@lumiva/db";
import { neuerSchluessel } from "@lumiva/db/crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { type Auth, authErstellen, geraetName } from "./auth";
import { kontextErstellen } from "./kontext";
import { cookies } from "./test-hilfen";

/*
 * Anmelden mit Passkey (Face ID), durchgespielt mit einem Authenticator in Software: ein
 * Schlüsselpaar wie im Secure Enclave des iPhones, Antworten nach WebAuthn Level 3
 * (https://www.w3.org/TR/webauthn-3/). Ohne Browser, direkt gegen den Auth-Handler.
 */

const HERKUNFT = "http://localhost:3000";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15";
const b64url = (b: Buffer) => b.toString("base64url");
const sha256 = (d: Buffer | string) => createHash("sha256").update(d).digest();

/** Kleinster CBOR-Kodierer (RFC 8949) für Attestierung und COSE-Schlüssel. */
function cbor(wert: unknown): Buffer {
  const kopf = (typ: number, n: number) =>
    n < 24
      ? Buffer.from([(typ << 5) | n])
      : n < 256
        ? Buffer.from([(typ << 5) | 24, n])
        : Buffer.from([(typ << 5) | 25, n >> 8, n & 255]);
  if (typeof wert === "number") return wert >= 0 ? kopf(0, wert) : kopf(1, -1 - wert);
  if (typeof wert === "string")
    return Buffer.concat([kopf(3, Buffer.byteLength(wert)), Buffer.from(wert)]);
  if (Buffer.isBuffer(wert)) return Buffer.concat([kopf(2, wert.length), wert]);
  const eintraege = wert instanceof Map ? [...wert] : Object.entries(wert as object);
  return Buffer.concat([
    kopf(5, eintraege.length),
    ...eintraege.flatMap(([k, v]) => [cbor(k), cbor(v)]),
  ]);
}

// Flags der Authenticator-Daten: UP = Benutzer anwesend, UV = Benutzer geprüft (Face ID), AT = Schlüssel dabei.
const UP = 0x01;
const UV = 0x04;
const AT = 0x40;

class Geraet {
  schluessel = generateKeyPairSync("ec", { namedCurve: "P-256" });
  id = randomBytes(16);
  zaehler = 0;

  authDaten(flags: number, mitSchluessel = false) {
    const zaehler = Buffer.alloc(4);
    zaehler.writeUInt32BE(this.zaehler);
    const teile: Buffer[] = [sha256("localhost"), Buffer.from([flags]), zaehler];
    if (mitSchluessel) {
      const jwk = this.schluessel.publicKey.export({ format: "jwk" });
      const cose = new Map<number, unknown>([
        [1, 2], // EC2
        [3, -7], // ES256
        [-1, 1], // P-256
        [-2, Buffer.from(jwk.x ?? "", "base64url")],
        [-3, Buffer.from(jwk.y ?? "", "base64url")],
      ]);
      const laenge = Buffer.alloc(2);
      laenge.writeUInt16BE(this.id.length);
      teile.push(Buffer.alloc(16), laenge, this.id, cbor(cose));
    }
    return Buffer.concat(teile);
  }

  registrieren(challenge: string) {
    const clientData = Buffer.from(
      JSON.stringify({ type: "webauthn.create", challenge, origin: HERKUNFT, crossOrigin: false }),
    );
    const attestierung = cbor({
      fmt: "none",
      attStmt: {},
      authData: this.authDaten(UP | UV | AT, true),
    });
    return {
      id: b64url(this.id),
      rawId: b64url(this.id),
      type: "public-key",
      authenticatorAttachment: "platform",
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64url(clientData),
        attestationObject: b64url(attestierung),
        transports: ["internal"],
      },
    };
  }

  anmelden(challenge: string, flags = UP | UV) {
    this.zaehler += 1;
    const clientData = Buffer.from(
      JSON.stringify({ type: "webauthn.get", challenge, origin: HERKUNFT, crossOrigin: false }),
    );
    const authDaten = this.authDaten(flags);
    const signatur = sign(
      "sha256",
      Buffer.concat([authDaten, sha256(clientData)]),
      this.schluessel.privateKey,
    );
    return {
      id: b64url(this.id),
      rawId: b64url(this.id),
      type: "public-key",
      authenticatorAttachment: "platform",
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64url(clientData),
        authenticatorData: b64url(authDaten),
        signature: b64url(signatur),
      },
    };
  }
}

/** Ein Browser: schickt Anfragen an den Auth-Handler und behält die Cookies. */
class Browser {
  kopf = new Headers();
  constructor(private auth: Auth) {}

  async rufe(pfad: string, body?: unknown) {
    const kopf = new Headers(this.kopf);
    kopf.set("origin", HERKUNFT);
    kopf.set("user-agent", IPHONE);
    if (body) kopf.set("content-type", "application/json");
    const antwort = await this.auth.handler(
      new Request(`${HERKUNFT}/api/auth${pfad}`, {
        method: body ? "POST" : "GET",
        headers: kopf,
        body: body ? JSON.stringify(body) : undefined,
      }),
    );
    this.kopf = cookies(antwort, this.kopf);
    const text = await antwort.text();
    return { status: antwort.status, json: text ? JSON.parse(text) : null };
  }
}

let db: Datenbank;
let auth: Auth;
const iphone = new Geraet();

beforeAll(async () => {
  db = await datenbankVerbinden({ art: "pglite" });
  auth = authErstellen({ db, secret: "x".repeat(32), baseURL: HERKUNFT });
});

afterEach(() => {
  vi.useRealTimers();
});

async function neuAngemeldet() {
  const browser = new Browser(auth);
  const { status } = await browser.rufe("/sign-up/email", {
    name: "Mag. Max Muster",
    email: "therapeut@test.at",
    password: "passwort-mit-laenge",
  });
  expect(status).toBe(200);
  return browser;
}

describe("Anmelden mit Face ID (Passkey)", () => {
  let browser: Browser;

  it("verlangt für neue Passkeys eine Anmeldung und Face ID am Gerät", async () => {
    const fremd = new Browser(auth);
    expect((await fremd.rufe("/passkey/generate-register-options")).status).toBe(401);

    browser = await neuAngemeldet();
    // Ohne Zwei-Faktor-Anmeldung kein Passkey: sonst ein Zugang ohne Code für jeden mit Passwort.
    const ohne = await browser.rufe("/passkey/generate-register-options");
    expect(ohne.status).toBe(403);
    expect(ohne.json.code).toBe("ZWEI_FAKTOR_FUER_PASSKEY");
    const ohneAbschluss = await browser.rufe("/passkey/verify-registration", {
      response: iphone.registrieren("egal"),
    });
    expect(ohneAbschluss.json.code).toBe("ZWEI_FAKTOR_FUER_PASSKEY");
    await db.update(schema.user).set({ twoFactorEnabled: true });

    const { status, json } = await browser.rufe("/passkey/generate-register-options");
    expect(status).toBe(200);
    expect(json.rp).toEqual({ id: "localhost", name: "LUMIVA" });
    expect(json.authenticatorSelection).toMatchObject({
      residentKey: "required",
      userVerification: "required",
    });
    // Im Schlüsselbund steht das Konto (E-Mail), nicht das Gerät.
    expect(json.user.name).toBe("therapeut@test.at");

    const fertig = await browser.rufe("/passkey/verify-registration", {
      response: iphone.registrieren(json.challenge),
    });
    expect(fertig.status).toBe(200);
    const [gespeichert] = await db.select().from(schema.passkey);
    expect(gespeichert?.name).toBe("iPhone");
  });

  it("lässt mit einer älteren Sitzung keinen Passkey hinzufügen", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 11 * 60_000 });
    const { status, json } = await browser.rufe("/passkey/generate-register-options");
    expect(status).toBe(403);
    expect(json.code).toBe("SESSION_NOT_FRESH");
  });

  it("meldet mit dem Passkey an, ohne Passwort und ohne Zwei-Faktor-Code", async () => {
    const neu = new Browser(auth);
    const optionen = await neu.rufe("/passkey/generate-authenticate-options");
    expect(optionen.json.userVerification).toBe("required");
    const { status } = await neu.rufe("/passkey/verify-authentication", {
      response: iphone.anmelden(optionen.json.challenge),
    });
    expect(status).toBe(200);
    const kontext = await kontextErstellen({
      db,
      auth,
      headers: neu.kopf,
      hauptschluessel: neuerSchluessel(),
    });
    expect(kontext.benutzer?.zweiFaktor).toBe(true);
  });

  it("lehnt eine Anmeldung ohne Face ID ab (nur „anwesend“, nicht geprüft)", async () => {
    const neu = new Browser(auth);
    const optionen = await neu.rufe("/passkey/generate-authenticate-options");
    const { status } = await neu.rufe("/passkey/verify-authentication", {
      response: iphone.anmelden(optionen.json.challenge, UP),
    });
    expect(status).not.toBe(200);
    expect(neu.kopf.get("cookie")).not.toContain("session_token");
  });

  it("lehnt einen fremden Schlüssel unter der richtigen Kennung ab", async () => {
    const neu = new Browser(auth);
    const optionen = await neu.rufe("/passkey/generate-authenticate-options");
    const falsch = new Geraet();
    falsch.id = iphone.id;
    // Zähler höher als der gespeicherte: Abgelehnt wird dann allein wegen der Signatur.
    falsch.zaehler = iphone.zaehler + 10;
    const { status } = await neu.rufe("/passkey/verify-authentication", {
      response: falsch.anmelden(optionen.json.challenge),
    });
    expect(status).not.toBe(200);
  });

  it("entfernt den Passkey; danach kommt damit niemand mehr hinein", async () => {
    const [p] = await db.select().from(schema.passkey);
    const weg = await browser.rufe("/passkey/delete-passkey", { id: p?.id });
    expect(weg.status).toBe(200);
    expect(
      await db
        .select()
        .from(schema.passkey)
        .where(eq(schema.passkey.userId, p?.userId ?? "")),
    ).toEqual([]);

    const neu = new Browser(auth);
    const optionen = await neu.rufe("/passkey/generate-authenticate-options");
    const { status } = await neu.rufe("/passkey/verify-authentication", {
      response: iphone.anmelden(optionen.json.challenge),
    });
    expect(status).not.toBe(200);
  });
});

describe("geraetName", () => {
  it("erkennt die gängigen Geräte grob", () => {
    expect(geraetName(IPHONE)).toBe("iPhone");
    expect(geraetName("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("Mac");
    expect(geraetName("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("Windows");
    expect(geraetName(null)).toBe("Gerät");
  });
});
