import { type Datenbank, datenbankVerbinden, schema } from "@lumiva/db";
import { neuerSchluessel } from "@lumiva/db/crypto";
import { wienDatum } from "@lumiva/domain";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { centZuEuro } from "./hellocash";
import { createCaller } from "./index";
import { kontextErstellen } from "./kontext";

let db: Datenbank;
const hauptschluessel = neuerSchluessel();

/** Nachgebaute helloCash-API v2: merkt sich Anfragen und antwortet wie die echte (laut Doku). */
const hellocash = {
  anfragen: [] as { methode: string; pfad: string; body: unknown; auth: string | null }[],
  /** Nächste Antwort auf POST /invoices ersetzen, z. B. durch einen Fehler. */
  stoerung: null as null | "netz" | "steuersatz",
  naechsteId: 500,
  /** Geparkte Belege (parked invoices) und gebuchte Belege, wie die Kasse sie führt. */
  geparkt: new Map<number, { name: string; items: { name: string; price: number }[] }>(),
  belege: new Map<
    number,
    { gross_total: number; items: { name: string }[]; payment_methods: { name: string }[] }
  >(),
};

/** Was die Praxis in der helloCash-App tut: geparkten Beleg mit Karte (Tap to Pay) kassieren. */
function inDerAppKassieren(geparktId: number) {
  const g = hellocash.geparkt.get(geparktId);
  if (!g) throw new Error("nicht geparkt");
  hellocash.geparkt.delete(geparktId);
  const id = ++hellocash.naechsteId;
  const brutto = g.items.reduce((s, i) => s + i.price, 0);
  hellocash.belege.set(id, {
    gross_total: brutto,
    items: g.items,
    payment_methods: [{ name: "Mollie Tap to Pay" }],
  });
  return id;
}

async function hellocashAttrappe(eingabe: string | URL | Request, init?: RequestInit) {
  const url = new URL(String(eingabe));
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  const auth = new Headers(init?.headers).get("authorization");
  const methode = init?.method ?? "GET";
  hellocash.anfragen.push({ methode, pfad: url.pathname, body, auth });
  const json = (daten: unknown, status = 200) => Response.json(daten, { status });
  if (url.origin !== "https://myhellocash.com") throw new Error(`unerwartet: ${url}`);
  if (auth !== "Bearer hc_test")
    return json({ error: { code: "unauthenticated", message: "Unauthenticated." } }, 401);
  const p = url.pathname.replace("/api/v2", "");
  if (p === "/employees") return json({ data: [{ id: 7, name: "Empfang", rank: 1 }] });
  if (p === "/tax-rates")
    return json({
      data: [0, 10, 20].map((tax_rate, id) => ({ id, tax_rate, status: "active" })),
    });
  if (p === "/invoices" && methode === "POST") {
    const stoerung = hellocash.stoerung;
    hellocash.stoerung = null;
    if (stoerung === "netz") throw new TypeError("fetch failed");
    if (stoerung === "steuersatz")
      return json({ error: { code: "tax_rate_not_found", message: "Tax rate not found." } }, 422);
    const id = ++hellocash.naechsteId;
    const brutto = body.items.reduce(
      (s: number, i: { price: number; quantity: number }) => s + i.price * i.quantity,
      0,
    );
    return json(
      {
        data: { id, invoice_number: `R-${id}`, status: "completed", gross_total: brutto },
        output: { link: `https://myhellocash.com/beleg/${id}`, qr: "data:image/svg+xml;base64,AA" },
      },
      201,
    );
  }
  if (p === "/parked-invoices" && methode === "POST") {
    const id = ++hellocash.naechsteId;
    hellocash.geparkt.set(id, { name: body.name, items: body.items });
    return json({ data: { id, name: body.name } }, 201);
  }
  const park = p.match(/^\/parked-invoices\/(\d+)(\/discard)?$/);
  if (park) {
    const id = Number(park[1]);
    if (!hellocash.geparkt.has(id))
      return json({ error: { code: "not_found", message: "Parked invoice not found" } }, 404);
    if (park[2]) hellocash.geparkt.delete(id);
    return json({ data: { id } });
  }
  if (p === "/invoices" && methode === "GET")
    return json({
      data: [...hellocash.belege].map(([id, b]) => ({ id, gross_total: b.gross_total })),
    });
  const beleg = p.match(/^\/invoices\/(\d+)$/);
  if (beleg && hellocash.belege.has(Number(beleg[1])))
    return json({
      data: {
        id: Number(beleg[1]),
        invoice_number: `R-${beleg[1]}`,
        ...hellocash.belege.get(Number(beleg[1])),
      },
    });
  if (/^\/invoices\/\d+\/cancellation$/.test(p) && methode === "POST")
    return json({ data: { status: "cancelled" } }, 201);
  return json({ error: { code: "not_found" } }, 404);
}

async function kontextFuer(benutzer: { id: string; name: string; email: string }) {
  const auth = {
    api: { getSession: async () => ({ user: { ...benutzer, twoFactorEnabled: true } }) },
  } as never;
  return kontextErstellen({ db, auth, headers: new Headers(), hauptschluessel });
}

/** Praxis mit einer Patientin und einer erledigten, abgerechneten Sitzung (90 €). */
async function praxisMitNote() {
  const maria = { id: "maria", name: "Mag. Maria Muster", email: "maria@test.at" };
  await db.insert(schema.user).values(maria);
  await createCaller(await kontextFuer(maria)).praxis.anlegen({
    name: "Praxis Muster",
    strasse: "Musterstraße 1",
    plz: "1010",
    ort: "Wien",
  });
  const api = createCaller(await kontextFuer(maria));
  const [einzel] = (await api.praxis.sitzungsarten()).filter((s) => s.name === "Einzelsitzung");
  const { id: patientId } = await api.patienten.anlegen({
    vorname: "Anna",
    nachname: "Berger",
    geburtsdatum: "1988-04-12",
    svNummer: "1237 010180",
    versicherungstraeger: "oegk",
    kontakt: { telefon: "", email: "", strasse: "Testgasse 2", plz: "1020", ort: "Wien" },
  });
  await api.doku.anlegen({
    patientId,
    art: "erstgespraech",
    inhalt: "x",
    diagnoseIcd10: ["F32.1"],
  });
  const neueNote = async (beginn: string) => {
    await api.termine.anlegen({
      patientId,
      sitzungsartId: einzel?.id ?? "",
      beginn: new Date(beginn),
    });
    const von = new Date(beginn);
    const offen = await api.termine.zeitraum({ von, bis: new Date(von.getTime() + 86_400_000) });
    for (const t of offen) await api.termine.status({ id: t.id, status: "erledigt" });
    return api.honorarnoten.ausstellen({
      patientId,
      terminIds: (await api.honorarnoten.offen({ patientId })).map((o) => o.id),
    });
  };
  return { api, neueNote };
}

beforeAll(async () => {
  db = await datenbankVerbinden({ art: "pglite" });
  vi.stubGlobal("fetch", vi.fn(hellocashAttrappe));
});
beforeEach(() => {
  hellocash.anfragen = [];
});
afterAll(() => {
  vi.unstubAllGlobals();
});

const maria = { id: "maria", name: "Mag. Maria Muster", email: "maria@test.at" };

/** Letzte Anfrage an helloCash für einen Pfad. */
const letzte = (pfad: RegExp) => hellocash.anfragen.filter((a) => pfad.test(a.pfad)).at(-1);

describe("Registrierkasse helloCash", () => {
  it("rechnet Cent genau in Euro um", () => {
    expect(centZuEuro(9000)).toBe(90);
    expect(centZuEuro(12345)).toBe(123.45);
    expect(() => centZuEuro(10.5)).toThrow();
  });

  it("prüft das Token beim Einrichten und speichert es verschlüsselt", async () => {
    const { api } = await praxisMitNote();
    expect(await api.zahlungen.verfuegbar()).toEqual({ kasse: false, testmodus: false });
    await expect(api.zahlungen.speichern({ token: "falsch" })).rejects.toMatchObject({
      code: "BAD_GATEWAY",
      message: expect.stringContaining("ungültig"),
    });
    await expect(
      api.zahlungen.speichern({ token: "hc_test", steuersatz: 13 }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("13 %") });
    await expect(
      api.zahlungen.speichern({ token: "hc_test", kassierId: 99 }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await db.select().from(schema.hellocashKonten)).toHaveLength(0);

    await api.zahlungen.speichern({ token: "hc_test", kassierId: 7 });
    const [konto] = await db.select().from(schema.hellocashKonten);
    expect(konto?.apiTokenEnc).not.toContain("hc_test");
    expect(await api.zahlungen.einstellungen()).toEqual({
      eingerichtet: true,
      kassierId: 7,
      kassierName: "Empfang",
      steuersatz: 0,
      testmodus: false,
      mitarbeiter: [{ id: 7, name: "Empfang" }],
    });
    // Leeres Token behält das gespeicherte.
    await api.zahlungen.speichern({ kassierId: 7, testmodus: true });
    expect(await api.zahlungen.verfuegbar()).toEqual({ kasse: true, testmodus: true });
    await api.zahlungen.speichern({ kassierId: 7 });
  });

  it("kassiert eine Honorarnote, bucht den Beleg und storniert ihn mit der Note", async () => {
    const api = createCaller(await kontextFuer(maria));
    const [patient] = await api.patienten.liste();
    const [einzel] = (await api.praxis.sitzungsarten()).filter((s) => s.name === "Einzelsitzung");
    await api.termine.anlegen({
      patientId: patient?.id ?? "",
      sitzungsartId: einzel?.id ?? "",
      beginn: new Date("2026-11-02T08:00:00Z"),
    });
    const [t] = await api.termine.zeitraum({
      von: new Date("2026-11-02T00:00:00Z"),
      bis: new Date("2026-11-03T00:00:00Z"),
    });
    await api.termine.status({ id: t?.id ?? "", status: "erledigt" });
    const note = await api.honorarnoten.ausstellen({
      patientId: patient?.id ?? "",
      terminIds: [t?.id ?? ""],
    });

    const beleg = await api.zahlungen.kassieren({ honorarnoteId: note.id, zahlungsart: "Bar" });
    expect(beleg).toMatchObject({
      betragCent: 9000,
      zahlungsart: "Bar",
      belegNummer: expect.stringMatching(/^R-\d+$/),
      link: expect.stringContaining("/beleg/"),
      qr: expect.stringMatching(/^data:image\/svg/),
      test: false,
    });
    expect(letzte(/\/invoices$/)?.body).toEqual({
      items: [
        { name: `Honorar lt. Honorarnote ${note.nummer}`, quantity: 1, price: 90, tax_rate: 0 },
      ],
      payment_method: "Bar",
      cashier_id: 7,
      text: `Honorarnote ${note.nummer}`,
      output_format: "digital",
      locale: "de_AT",
      test_mode: false,
    });
    // Keine Gesundheitsdaten an helloCash.
    expect(JSON.stringify(hellocash.anfragen)).not.toMatch(/Anna|Berger|F32|Einzelsitzung/);

    const [eintrag] = (await api.honorarnoten.liste()).filter((n) => n.id === note.id);
    expect(eintrag).toMatchObject({ bezahltAm: wienDatum(new Date()), offenCent: 0 });
    const kassiert = await db
      .select()
      .from(schema.protokoll)
      .where(and(eq(schema.protokoll.objektId, note.id), eq(schema.protokoll.aktion, "kassiert")));
    expect(kassiert).toHaveLength(1);
    await expect(
      api.zahlungen.kassieren({ honorarnoteId: note.id, zahlungsart: "Bar" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await api.honorarnoten.pdf({ id: note.id })).base64.length).toBeGreaterThan(100);

    // Storno der Note storniert den Beleg in helloCash.
    await api.honorarnoten.stornieren({ id: note.id });
    const [zahlung] = await db
      .select()
      .from(schema.zahlungen)
      .where(eq(schema.zahlungen.honorarnoteId, note.id));
    expect(letzte(/cancellation$/)).toMatchObject({
      pfad: `/api/v2/invoices/${zahlung?.belegId}/cancellation`,
      body: { cashier_id: 7, reason: `Storno Honorarnote ${note.nummer}` },
    });
    expect(zahlung?.status).toBe("storniert");
  });

  it("vermerkt nichts als bezahlt, wenn helloCash ablehnt oder nicht antwortet", async () => {
    const api = createCaller(await kontextFuer(maria));
    const [patient] = await api.patienten.liste();
    const [einzel] = (await api.praxis.sitzungsarten()).filter((s) => s.name === "Einzelsitzung");
    await api.termine.anlegen({
      patientId: patient?.id ?? "",
      sitzungsartId: einzel?.id ?? "",
      beginn: new Date("2026-11-09T08:00:00Z"),
    });
    const [t] = await api.termine.zeitraum({
      von: new Date("2026-11-09T00:00:00Z"),
      bis: new Date("2026-11-10T00:00:00Z"),
    });
    await api.termine.status({ id: t?.id ?? "", status: "erledigt" });
    const terminId = t?.id ?? "";

    hellocash.stoerung = "steuersatz";
    await expect(
      api.zahlungen.kassieren({ terminId, zahlungsart: "Bankomat" }),
    ).rejects.toMatchObject({ code: "BAD_GATEWAY", message: expect.stringContaining("0 %") });
    hellocash.stoerung = "netz";
    await expect(
      api.zahlungen.kassieren({ terminId, zahlungsart: "Bankomat" }),
    ).rejects.toMatchObject({ message: expect.stringContaining("nachsehen") });
    const versuche = await db
      .select()
      .from(schema.zahlungen)
      .where(eq(schema.zahlungen.terminId, terminId));
    expect(versuche.map((z) => z.status)).toEqual(["fehlgeschlagen", "fehlgeschlagen"]);
    const [termin] = await api.termine.zeitraum({
      von: new Date("2026-11-09T00:00:00Z"),
      bis: new Date("2026-11-10T00:00:00Z"),
    });
    expect(termin?.bezahltAm).toBeNull();

    // Danach geht es normal.
    await api.zahlungen.kassieren({ terminId, zahlungsart: "Bankomat" });
    expect(letzte(/\/invoices$/)?.body).toMatchObject({
      payment_method: "Bankomat",
      items: [{ name: "Honorar Sitzung 09.11.2026", price: 90 }],
    });
  });
});

describe("Kassieren nach der Sitzung", () => {
  it("kassiert jede Sitzung gleich danach und rechnet das auf der Honorarnote an", async () => {
    const api = createCaller(await kontextFuer(maria));
    const heute = wienDatum(new Date());
    const [patient] = await api.patienten.liste();
    const patientId = patient?.id ?? "";
    const [einzel] = (await api.praxis.sitzungsarten()).filter((s) => s.name === "Einzelsitzung");
    const sitzung = async (tag: string) => {
      await api.termine.anlegen({
        patientId,
        sitzungsartId: einzel?.id ?? "",
        beginn: new Date(`${tag}T08:00:00Z`),
      });
      const [t] = await api.termine.zeitraum({
        von: new Date(`${tag}T00:00:00Z`),
        bis: new Date(`${tag}T23:00:00Z`),
      });
      if (!t) throw new Error("Termin fehlt");
      return t;
    };
    const kassieren = async (terminId: string, abschliessen = false) => {
      const beleg = await api.zahlungen.kassieren({
        terminId,
        abschliessen,
        zahlungsart: "Kreditkarte",
      });
      expect(beleg).toMatchObject({ betragCent: 9000, zahlungsart: "Kreditkarte" });
    };

    // Noch geplant: erst nach der Sitzung, dann ein Klick für erledigt und kassieren.
    const a = await sitzung("2026-10-20");
    await expect(
      api.zahlungen.kassieren({ terminId: a.id, zahlungsart: "Bar" }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
    });
    await kassieren(a.id, true);
    expect(letzte(/\/invoices$/)?.body).toMatchObject({
      items: [{ name: "Honorar Sitzung 20.10.2026", quantity: 1, price: 90, tax_rate: 0 }],
      payment_method: "Kreditkarte",
      text: "Sitzung vom 20.10.2026",
    });
    expect(JSON.stringify(hellocash.anfragen)).not.toMatch(/Anna|Berger|F32|Einzelsitzung/);
    const [nachher] = await api.termine.zeitraum({
      von: new Date("2026-10-20T00:00:00Z"),
      bis: new Date("2026-10-21T00:00:00Z"),
    });
    expect(nachher).toMatchObject({ status: "erledigt", bezahltAm: heute });
    // Bezahlt: kein zweites Mal, und der Status bleibt.
    await expect(
      api.zahlungen.kassieren({ terminId: a.id, zahlungsart: "Bar" }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
    });
    await expect(api.termine.status({ id: a.id, status: "abgesagt" })).rejects.toMatchObject({
      code: "CONFLICT",
    });

    // Zweite Sitzung bleibt offen; die Note über beide verlangt nur noch den Rest.
    const b = await sitzung("2026-10-27");
    await api.termine.status({ id: b.id, status: "erledigt" });
    const offen = await api.honorarnoten.offen({ patientId });
    expect(offen.find((t) => t.id === a.id)?.bezahltAm).toBe(heute);
    expect(offen.find((t) => t.id === b.id)?.bezahltAm).toBeNull();
    const note = await api.honorarnoten.ausstellen({ patientId, terminIds: [a.id, b.id] });
    let eintrag = (await api.honorarnoten.liste()).find((n) => n.id === note.id);
    expect(eintrag).toMatchObject({ summeCent: 18000, offenCent: 9000, bezahltAm: null });
    expect((await api.honorarnoten.pdf({ id: note.id })).base64.length).toBeGreaterThan(100);

    const rest = await api.zahlungen.kassieren({ honorarnoteId: note.id, zahlungsart: "Bar" });
    expect(rest.betragCent).toBe(9000);
    eintrag = (await api.honorarnoten.liste()).find((n) => n.id === note.id);
    expect(eintrag?.bezahltAm).toBe(heute);

    // Alle Sitzungen schon bezahlt: Die Note ist gleich beim Ausstellen bezahlt.
    const c = await sitzung("2026-10-13");
    await api.termine.status({ id: c.id, status: "erledigt" });
    await kassieren(c.id);
    const voll = await api.honorarnoten.ausstellen({ patientId, terminIds: [c.id] });
    expect((await api.honorarnoten.liste()).find((n) => n.id === voll.id)?.bezahltAm).toBe(heute);
  });

  it("Karte mit Tap to Pay: parkt den Beleg, erkennt das Kassieren in der helloCash-App", async () => {
    const api = createCaller(await kontextFuer(maria));
    const [patient] = await api.patienten.liste();
    const [einzel] = (await api.praxis.sitzungsarten()).filter((s) => s.name === "Einzelsitzung");
    const sitzung = async (tag: string) => {
      await api.termine.anlegen({
        patientId: patient?.id ?? "",
        sitzungsartId: einzel?.id ?? "",
        beginn: new Date(`${tag}T17:00:00Z`),
      });
      const [t] = await api.termine.zeitraum({
        von: new Date(`${tag}T00:00:00Z`),
        bis: new Date(`${tag}T23:00:00Z`),
      });
      if (!t) throw new Error("kein Termin");
      return t;
    };
    const a = await sitzung("2026-12-01");
    // Erst nach „Erledigt“.
    await expect(api.zahlungen.parken({ terminId: a.id })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    await api.termine.status({ id: a.id, status: "erledigt" });

    const geparkt = await api.zahlungen.parken({ terminId: a.id });
    expect(geparkt).toMatchObject({
      betragCent: 9000,
      name: expect.stringMatching(/^Sitzung 01\.12\. 18:00 · LV-[0-9A-F]{8}$/),
    });
    const anfrage = letzte(/\/parked-invoices$/);
    // In helloCash nur Datum, Uhrzeit, Betrag und eine Referenz, kein Name.
    expect(anfrage?.body).toEqual({
      name: expect.stringMatching(/^Sitzung 01\.12\. 18:00 · LV-[0-9A-F]{8}$/),
      items: [
        {
          name: expect.stringMatching(/^Honorar Sitzung 01\.12\.2026 · LV-[0-9A-F]{8}$/),
          quantity: 1,
          price: 90,
          tax_rate: 0,
        },
      ],
    });
    expect(JSON.stringify(anfrage?.body)).not.toMatch(/Anna|Berger|F32/);
    // Nochmal: derselbe geparkte Beleg, kein zweiter.
    expect(await api.zahlungen.parken({ terminId: a.id })).toEqual(geparkt);
    expect(hellocash.geparkt.size).toBe(1);

    const [mitPark] = await api.termine.zeitraum({
      von: new Date("2026-12-01T00:00:00Z"),
      bis: new Date("2026-12-02T00:00:00Z"),
    });
    expect(mitPark?.geparkt).toBe(geparkt.zahlungId);
    // Solange der Beleg geparkt ist, bleibt die Sitzung, wie sie ist.
    await expect(api.termine.status({ id: a.id, status: "abgesagt" })).rejects.toMatchObject({
      code: "CONFLICT",
      message: expect.stringContaining("Geparkt"),
    });
    await expect(
      api.honorarnoten.ausstellen({ patientId: patient?.id ?? "", terminIds: [a.id] }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await api.zahlungen.geparkt({ zahlungId: geparkt.zahlungId })).toEqual({
      status: "offen",
      betragCent: 9000,
    });

    // In der helloCash-App mit Tap to Pay kassiert: LUMIVA findet den Beleg und vermerkt ihn.
    const [geparktId] = [...hellocash.geparkt.keys()];
    const belegId = inDerAppKassieren(geparktId ?? 0);
    expect(await api.zahlungen.geparkt({ zahlungId: geparkt.zahlungId })).toEqual({
      status: "bezahlt",
      betragCent: 9000,
      zahlungsart: "Mollie Tap to Pay",
      belegNummer: `R-${belegId}`,
    });
    const [bezahlt] = await api.termine.zeitraum({
      von: new Date("2026-12-01T00:00:00Z"),
      bis: new Date("2026-12-02T00:00:00Z"),
    });
    expect(bezahlt).toMatchObject({ geparkt: null, kassieren: null });
    expect(bezahlt?.bezahltAm).not.toBeNull();

    // Doch bar: Der geparkte Beleg wird in helloCash verworfen, dann bar gebucht.
    const b = await sitzung("2026-12-02");
    await api.termine.status({ id: b.id, status: "erledigt" });
    const zweiter = await api.zahlungen.parken({ terminId: b.id });
    expect(hellocash.geparkt.size).toBe(1);
    await api.zahlungen.kassieren({ terminId: b.id, zahlungsart: "Bar" });
    expect(hellocash.geparkt.size).toBe(0);
    expect(letzte(/\/discard$/)).toBeTruthy();
    expect(await api.zahlungen.geparkt({ zahlungId: zweiter.zahlungId })).toMatchObject({
      status: "verworfen",
    });

    // In helloCash verworfen: Das lässt sich nicht sicher erkennen, also nichts vermuten.
    // Erst „Beleg zurückziehen“ macht die Sitzung wieder offen.
    const c = await sitzung("2026-12-03");
    await api.termine.status({ id: c.id, status: "erledigt" });
    const dritter = await api.zahlungen.parken({ terminId: c.id });
    hellocash.geparkt.clear();
    expect(await api.zahlungen.geparkt({ zahlungId: dritter.zahlungId })).toMatchObject({
      status: "unklar",
    });
    await expect(api.zahlungen.parken({ terminId: c.id })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    await api.zahlungen.parkZurueckziehen({ zahlungId: dritter.zahlungId });
    expect(await api.zahlungen.geparkt({ zahlungId: dritter.zahlungId })).toMatchObject({
      status: "verworfen",
    });
    const neu = await api.zahlungen.parken({ terminId: c.id });
    expect(neu.zahlungId).not.toBe(dritter.zahlungId);
  });
});
