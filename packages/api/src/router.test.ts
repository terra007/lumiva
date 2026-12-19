import { type Datenbank, datenbankVerbinden, schema } from "@lumiva/db";
import { entschluesseln, neuerSchluessel } from "@lumiva/db/crypto";
import { tageAddieren, wienDatum, wienZeit, wienZuDate } from "@lumiva/domain";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { createCaller } from "./index";
import type { Kontext } from "./trpc";

let db: Datenbank;
/** Kleinstes PNG (1×1 Pixel). */
const PNG_1X1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

const hauptschluessel = neuerSchluessel();

async function benutzerAnlegen(id: string, name: string) {
  await db.insert(schema.user).values({ id, name, email: `${id}@test.at` });
  return { id, name, email: `${id}@test.at`, zweiFaktor: true };
}

/** Kontext wie im echten Server: Praxis und Schlüssel aus der Mitgliedschaft. */
async function kontextFuer(benutzer: Kontext["benutzer"]): Promise<Kontext> {
  const { kontextErstellen } = await import("./kontext");
  const authAttrappe = {
    api: {
      getSession: async () => (benutzer ? { user: { ...benutzer, twoFactorEnabled: true } } : null),
    },
  } as unknown as Parameters<typeof kontextErstellen>[0]["auth"];
  return kontextErstellen({
    db,
    auth: authAttrappe,
    headers: new Headers(),
    hauptschluessel,
    weiterePraxen: true,
  });
}

beforeAll(async () => {
  db = await datenbankVerbinden({ art: "pglite" });
});

describe("LUMIVA-API", () => {
  it("meldet ihren Status ohne Anmeldung und verlangt sonst eine Anmeldung", async () => {
    const api = createCaller(await kontextFuer(null));
    expect(await api.status()).toEqual({ name: "LUMIVA", claim: "Klarheit für deine Praxis." });
    await expect(api.patienten.liste()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("lässt ohne Zwei-Faktor-Anmeldung nichts zu außer der Frage, wer man ist", async () => {
    const ohne = await benutzerAnlegen("ohne2fa", "Mag. Otto Ohne");
    const { kontextErstellen } = await import("./kontext");
    const auth = {
      api: { getSession: async () => ({ user: { ...ohne, twoFactorEnabled: false } }) },
    } as unknown as Parameters<typeof kontextErstellen>[0]["auth"];
    const api = createCaller(
      await kontextErstellen({
        db,
        auth,
        headers: new Headers(),
        hauptschluessel,
        weiterePraxen: true,
      }),
    );
    expect((await api.praxis.ich()).benutzer).toMatchObject({ id: "ohne2fa", zweiFaktor: false });
    await expect(
      api.praxis.anlegen({ name: "Praxis Ohne", strasse: "Ring 1", plz: "1010", ort: "Wien" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(api.patienten.liste()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("deckt den Praxisalltag ab: Praxis, Patientin, Termin, Doku, Honorarnote", async () => {
    const maria = await benutzerAnlegen("maria", "Mag. Maria Muster");
    let api = createCaller(await kontextFuer(maria));
    await expect(api.patienten.liste()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

    await api.praxis.anlegen({
      name: "Praxis Muster",
      strasse: "Musterstraße 1",
      plz: "1010",
      ort: "Wien",
    });
    api = createCaller(await kontextFuer(maria));
    const [einzel] = (await api.praxis.sitzungsarten()).filter((s) => s.name === "Einzelsitzung");
    expect(einzel?.honorarCent).toBe(9000);

    const { id: patientId } = await api.patienten.anlegen({
      vorname: "Anna",
      nachname: "Berger",
      geburtsdatum: "1988-04-12",
      svNummer: "1237 010180",
      versicherungstraeger: "oegk",
      kontakt: { telefon: "", email: "", strasse: "Testgasse 2", plz: "1020", ort: "Wien" },
    });

    // Gesundheitsdaten liegen nur verschlüsselt in der Datenbank.
    const [roh] = await db.select().from(schema.patienten);
    expect(roh?.nachnameEnc).not.toContain("Berger");

    await api.termine.anlegen({
      patientId,
      sitzungsartId: einzel?.id ?? "",
      beginn: new Date("2026-11-02T08:00:00Z"),
      anzahl: 3,
    });
    const termine = await api.termine.zeitraum({
      von: new Date("2026-11-01"),
      bis: new Date("2026-11-30"),
    });
    expect(termine.map((t) => t.patientName)).toEqual([
      "Anna Berger",
      "Anna Berger",
      "Anna Berger",
    ]);
    const [erster] = termine;
    await api.termine.status({ id: erster?.id ?? "", status: "erledigt" });

    const details = await api.patienten.details({ id: patientId });
    expect(details.sitzungen).toBe(1);
    expect(details.kontakt).toMatchObject({ strasse: "Testgasse 2", plz: "1020", ort: "Wien" });
    expect(details.zuschussAntragFaellig).toBe(false);
    await api.doku.anlegen({
      patientId,
      terminId: erster?.id,
      art: "erstgespraech",
      inhalt: "Erstgespräch",
      diagnoseIcd10: ["f32.1", "F41.1", "F32.1"],
    });
    expect((await api.doku.liste({ patientId }))[0]?.diagnoseIcd10).toBe("F32.1, F41.1");

    // Bearbeiten; Löschen legt nur in den Papierkorb.
    const { id: notizId } = await api.doku.anlegen({
      patientId,
      art: "verlauf",
      inhalt: "- Thema: Schlaf",
      diagnoseIcd10: ["F51.0"],
    });
    await api.doku.bearbeiten({ id: notizId, inhalt: "- Thema: Schlaf, Arbeit" });
    const bearbeitet = (await api.doku.liste({ patientId })).find((e) => e.id === notizId);
    expect(bearbeitet?.inhalt).toBe("- Thema: Schlaf, Arbeit");
    expect(bearbeitet?.geaendertAm).toBeInstanceOf(Date);
    await expect(api.doku.bearbeiten({ id: notizId, inhalt: "" })).rejects.toThrow();
    await api.doku.loeschen({ id: notizId });
    const geloescht = (await api.doku.liste({ patientId })).find((e) => e.id === notizId);
    expect(geloescht?.geloeschtAm).toBeInstanceOf(Date);
    await api.doku.wiederherstellen({ id: notizId });
    expect(
      (await api.doku.liste({ patientId })).find((e) => e.id === notizId)?.geloeschtAm,
    ).toBeNull();
    await api.doku.loeschen({ id: notizId });

    const offen = await api.honorarnoten.offen({ patientId });
    expect(offen).toHaveLength(1);
    // Im Kalender: erledigt und noch ohne Note → „Honorarnote ausstellen“; geplante nicht.
    const imKalender = () =>
      api.termine.zeitraum({ von: new Date("2026-11-01"), bis: new Date("2026-11-30") });
    expect((await imKalender()).map((t) => [t.abrechenbar, t.honorarnote])).toEqual([
      [true, null],
      [false, null],
      [false, null],
    ]);
    // Stempel und Unterschrift: nur PNG; die Note merkt sich, mit welcher sie ausgestellt wurde.
    const e = await api.praxis.einstellungen();
    await api.praxis.speichern({
      name: e.name,
      strasse: e.strasse,
      plz: e.plz,
      ort: e.ort,
      email: e.email,
      iban: e.iban,
      behandlungsmethode: "Hypnosepsychotherapie",
      stempel: "Praxis für\r\nPsychotherapie\r\nHypnose",
      stempelName: "Mag. Maria Test",
    });
    await expect(
      api.praxis.unterschriftSpeichern({ png: Buffer.from("<svg/>").toString("base64") }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      api.praxis.unterschriftSpeichern({ png: `${PNG_1X1.slice(0, 20)}AAAA` }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await api.praxis.unterschriftSpeichern({ png: PNG_1X1 });
    expect(await api.praxis.einstellungen()).toMatchObject({
      behandlungsmethode: "Hypnosepsychotherapie",
      stempel: "Praxis für\nPsychotherapie\nHypnose",
      stempelName: "Mag. Maria Test",
      unterschrift: `data:image/png;base64,${PNG_1X1}`,
    });
    const note = await api.honorarnoten.ausstellen({
      patientId,
      terminIds: offen.map((o) => o.id),
    });
    expect(note.nummer).toMatch(/^\d{4}-0001$/);
    const [mitNote] = await imKalender();
    expect(mitNote?.abrechenbar).toBe(false);
    expect(mitNote?.honorarnote).toEqual({ id: note.id, nummer: note.nummer, offenCent: 9000 });
    expect(await api.honorarnoten.offen({ patientId })).toHaveLength(0);
    expect(await api.honorarnoten.abrechenbar()).toEqual([]);

    const pdf = await api.honorarnoten.pdf({ id: note.id });
    expect(Buffer.from(pdf.base64, "base64").subarray(0, 4).toString()).toBe("%PDF");
    const mitBild = (b64: string) =>
      Buffer.from(b64, "base64").toString("latin1").includes("/Image");
    expect(mitBild(pdf.base64)).toBe(true);
    // Ohne Unterschrift für neue Noten: Die ausgestellte behält ihre.
    await api.praxis.unterschriftEntfernen();
    expect((await api.praxis.einstellungen()).unterschrift).toBeNull();
    expect(mitBild((await api.honorarnoten.pdf({ id: note.id })).base64)).toBe(true);
    // Der Name auf dem Stempel (mit Titel) steht in der Note.
    const [gespeichert] = await db
      .select()
      .from(schema.honorarnoten)
      .where(eq(schema.honorarnoten.id, note.id));
    const zugang = (await kontextFuer(maria)).praxis;
    expect(
      JSON.parse(
        entschluesseln(
          gespeichert?.inhaltEnc ?? "",
          zugang?.schluessel ?? Buffer.alloc(0),
          `honorarnoten.inhalt:${note.id}`,
        ),
      ).therapeut.name,
    ).toBe("Mag. Maria Test");

    // Sitzungsart löschen: unbenutzte ganz; benutzte bleibt für ihre Termine, ist aber nicht mehr
    // zu wählen.
    const arten = await api.praxis.sitzungsarten();
    const paar = arten.find((a) => a.name === "Paarsitzung")?.id ?? "";
    const doppel = arten.find((a) => a.name === "Doppelsitzung")?.id ?? "";
    await api.termine.anlegen({
      patientId,
      sitzungsartId: doppel,
      beginn: new Date("2026-09-15T08:00:00Z"),
    });
    await api.praxis.sitzungsartLoeschen({ id: paar });
    await api.praxis.sitzungsartLoeschen({ id: doppel });
    expect((await api.praxis.sitzungsarten()).map((a) => a.name)).toEqual([
      "Einzelsitzung",
      "Erster Kontakt",
    ]);
    const artRoh = (id: string) =>
      db.select().from(schema.sitzungsarten).where(eq(schema.sitzungsarten.id, id));
    expect(await artRoh(paar)).toEqual([]);
    expect((await artRoh(doppel))[0]?.geloeschtAm).toBeInstanceOf(Date);
    const [alterTermin] = await api.termine.zeitraum({
      von: new Date("2026-09-15"),
      bis: new Date("2026-09-16"),
    });
    expect(alterTermin?.sitzungsart).toBe("Doppelsitzung");
    await expect(
      api.termine.anlegen({
        patientId,
        sitzungsartId: doppel,
        beginn: new Date("2026-09-22T08:00:00Z"),
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // Abgerechnete Termine lassen sich nicht mehr umstellen; nach Storno wieder abrechenbar.
    await expect(
      api.termine.status({ id: erster?.id ?? "", status: "abgesagt" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await api.honorarnoten.stornieren({ id: note.id });
    expect(await api.honorarnoten.offen({ patientId })).toHaveLength(1);
    const [abrechenbar, ...weitere] = await api.honorarnoten.abrechenbar();
    expect(weitere).toEqual([]);
    expect(abrechenbar).toMatchObject({ patientId, patientName: "Anna Berger", summeCent: 9000 });
    expect(abrechenbar?.sitzungen.map((t) => t.id)).toEqual([erster?.id]);

    // Serien behalten die Wiener Uhrzeit über die Zeitumstellung (25.10.2026).
    await api.termine.anlegen({
      patientId,
      sitzungsartId: einzel?.id ?? "",
      beginn: new Date("2026-10-19T08:00:00Z"), // 10:00 Sommerzeit
      anzahl: 2,
      // Der 26.10. ist Nationalfeiertag; hier geht es um die Uhrzeit.
      auslassen: false,
    });
    const serie = await api.termine.zeitraum({
      von: new Date("2026-10-19"),
      bis: new Date("2026-10-27"),
    });
    expect(serie.map((t) => t.beginn.toISOString())).toEqual([
      "2026-10-19T08:00:00.000Z",
      "2026-10-26T09:00:00.000Z", // weiterhin 10:00, jetzt Winterzeit
    ]);

    // Alle zwei Wochen bis zu einem Enddatum; Feiertag (8.12.) und eigene Abwesenheit fallen weg.
    await api.abwesenheiten.anlegen({ von: "2027-01-04", bis: "2027-01-08", art: "urlaub" });
    const zweiwoechig = await api.termine.anlegen({
      patientId,
      sitzungsartId: einzel?.id ?? "",
      beginn: new Date("2026-11-24T08:00:00Z"),
      abstandWochen: 2,
      bis: "2027-01-19",
    });
    expect(zweiwoechig).toMatchObject({
      anzahl: 3,
      ausgelassen: [
        { datum: "2026-12-08", grund: "Mariä Empfängnis" },
        { datum: "2027-01-05", grund: "Abwesenheit" },
      ],
    });
    const tage = (
      await api.termine.zeitraum({
        von: new Date("2026-11-20"),
        bis: new Date("2027-01-20"),
        patientId,
      })
    ).map((t) => wienDatum(t.beginn));
    expect(tage).toEqual(["2026-11-24", "2026-12-22", "2027-01-19"]);
    await expect(
      api.termine.anlegen({
        patientId,
        sitzungsartId: einzel?.id ?? "",
        beginn: new Date("2026-11-24T08:00:00Z"),
        bis: "2026-11-01",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // Termin morgen: steht in der Übersicht unter „Morgen“, nicht unter heute.
    const morgenDatum = tageAddieren(wienDatum(new Date()), 1);
    await api.termine.anlegen({
      patientId,
      sitzungsartId: einzel?.id ?? "",
      beginn: wienZuDate(morgenDatum, "09:00"),
    });
    const uebersicht = await api.uebersicht.heute();
    expect(uebersicht.aktivePatienten).toBe(1);
    expect(uebersicht.morgen.datum).toBe(morgenDatum);
    expect(uebersicht.morgen.termine.map((t) => wienZeit(t.beginn))).toContain("09:00");
    expect(uebersicht.termine.some((t) => wienDatum(t.beginn) === morgenDatum)).toBe(false);
  });

  it("trennt Praxen und schützt Akten vor der Assistenz", async () => {
    const fremd = await benutzerAnlegen("fremd", "Dr. Fremd");
    let apiFremd = createCaller(await kontextFuer(fremd));
    await apiFremd.praxis.anlegen({
      name: "Andere Praxis",
      strasse: "Hauptplatz 1",
      plz: "8010",
      ort: "Graz",
    });
    apiFremd = createCaller(await kontextFuer(fremd));
    expect(await apiFremd.patienten.liste()).toEqual([]);

    const [maria] = await db.select().from(schema.mitgliedschaften);
    const assistenz = await benutzerAnlegen("assistenz", "Alex Assistenz");
    await db
      .insert(schema.mitgliedschaften)
      .values({ praxisId: maria?.praxisId ?? "", benutzerId: assistenz.id, rolle: "assistenz" });
    const apiAssistenz = createCaller(await kontextFuer(assistenz));
    const [patient] = await apiAssistenz.patienten.liste();
    expect(patient?.nachname).toBe("Berger");
    await expect(apiAssistenz.doku.liste({ patientId: patient?.id ?? "" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    const [note] = await apiAssistenz.honorarnoten.liste();
    await expect(apiAssistenz.honorarnoten.pdf({ id: note?.id ?? "" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(apiFremd.patienten.details({ id: patient?.id ?? "" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("zeigt Feiertage und Abwesenheiten, Details nur dem Therapeuten selbst", async () => {
    const maria = {
      id: "maria",
      name: "Mag. Maria Muster",
      email: "maria@test.at",
      zweiFaktor: true,
    };
    const api = createCaller(await kontextFuer(maria));
    const { id } = await api.abwesenheiten.anlegen({
      von: "2026-12-21",
      bis: "2027-01-06",
      art: "krankenstand",
      notiz: "Reha",
    });
    await expect(
      api.abwesenheiten.anlegen({ von: "2026-12-21", bis: "2026-12-20", art: "urlaub" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // Art und Notiz liegen nur verschlüsselt in der Datenbank.
    const [roh] = await db
      .select()
      .from(schema.abwesenheiten)
      .where(eq(schema.abwesenheiten.id, id));
    expect(roh?.artEnc).not.toContain("krankenstand");
    expect(roh?.notizEnc).not.toContain("Reha");

    const woche = await api.abwesenheiten.zeitraum({ von: "2026-12-21", bis: "2026-12-27" });
    expect(woche.feiertage.map((f) => f.name)).toEqual(["Christtag", "Stefanitag"]);
    expect(woche.abwesenheiten).toMatchObject([
      { id, eigene: true, art: "krankenstand", notiz: "Reha", name: "Mag. Maria Muster" },
    ]);

    const assistenz = {
      id: "assistenz",
      name: "Alex Assistenz",
      email: "assistenz@test.at",
      zweiFaktor: true,
    };
    const apiAssistenz = createCaller(await kontextFuer(assistenz));
    const fuerAssistenz = await apiAssistenz.abwesenheiten.zeitraum({
      von: "2026-12-21",
      bis: "2026-12-27",
    });
    expect(fuerAssistenz.abwesenheiten).toMatchObject([
      { eigene: false, art: "sonstiges", notiz: null },
    ]);
    await expect(apiAssistenz.abwesenheiten.loeschen({ id })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    const fremd = { id: "fremd", name: "Dr. Fremd", email: "fremd@test.at", zweiFaktor: true };
    const apiFremd = createCaller(await kontextFuer(fremd));
    expect(
      (await apiFremd.abwesenheiten.zeitraum({ von: "2026-12-21", bis: "2026-12-27" }))
        .abwesenheiten,
    ).toEqual([]);

    await api.abwesenheiten.loeschen({ id });
    expect(
      (await api.abwesenheiten.zeitraum({ von: "2026-12-21", bis: "2026-12-27" })).abwesenheiten,
    ).toEqual([]);
  });

  it("führt Orte für Termine und warnt vor Überschneidungen", async () => {
    const olga = await benutzerAnlegen("olga", "Dr. Olga Ort");
    let api = createCaller(await kontextFuer(olga));
    await api.praxis.anlegen({ name: "Praxis Ort", strasse: "Ring 1", plz: "1010", ort: "Wien" });
    api = createCaller(await kontextFuer(olga));
    await api.praxis.orteSpeichern({
      orte: [{ name: "Wien" }, { name: "Eggendorf im Thale" }, { name: "Wien" }],
    });
    expect(await api.praxis.orte()).toEqual(["Wien", "Eggendorf im Thale"]);

    const [art] = (await api.praxis.sitzungsarten()).filter((s) => s.name === "Einzelsitzung");
    const { id: patientId } = await api.patienten.anlegen({
      vorname: "Paul",
      nachname: "Platz",
      geburtsdatum: "1990-01-01",
      svNummer: "1237 010180",
      versicherungstraeger: "oegk",
      kontakt: { telefon: "", email: "", strasse: "Gasse 1", plz: "1010", ort: "Wien" },
    });
    const termin = {
      patientId,
      sitzungsartId: art?.id ?? "",
      beginn: new Date("2026-12-14T08:00:00Z"),
      ort: "Wien",
    };
    await api.termine.anlegen({ ...termin, ort: "Eggendorf im Thale", pruefen: true });
    await expect(api.termine.anlegen({ ...termin, ort: "Graz" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    // Hat die Praxis Orte, muss jeder Termin einen haben.
    await expect(api.termine.anlegen({ ...termin, ort: null })).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "Bitte wähle, wo die Sitzung stattfindet.",
    });

    // 30 Minuten später überschneidet sich; mit Prüfung wird nichts angelegt, nur gemeldet.
    const spaeter = { ...termin, beginn: new Date("2026-12-14T08:30:00Z"), pruefen: true };
    const warnung = await api.termine.anlegen(spaeter);
    expect(warnung.anzahl).toBe(0);
    expect(warnung.ueberschneidungen).toEqual([
      { beginn: new Date("2026-12-14T08:00:00Z"), ende: new Date("2026-12-14T08:50:00Z") },
    ]);
    // Direkt anschließend passt, und „trotzdem“ legt an.
    const danach = { ...termin, beginn: new Date("2026-12-14T08:50:00Z"), pruefen: true };
    expect((await api.termine.anlegen(danach)).anzahl).toBe(1);
    expect((await api.termine.anlegen({ ...spaeter, pruefen: false })).anzahl).toBe(1);

    const tag = await api.termine.zeitraum({
      von: new Date("2026-12-14T00:00:00Z"),
      bis: new Date("2026-12-15T00:00:00Z"),
    });
    expect(tag.map((t) => t.ort)).toEqual(["Eggendorf im Thale", "Wien", "Wien"]);
    const [erster, , dritter] = tag;
    const verschieben = (id: string | undefined) =>
      api.termine.verschieben({ id: id ?? "", beginn: termin.beginn, pruefen: true });

    // Der Termin selbst zählt nicht, nur der um 08:30.
    expect((await verschieben(erster?.id)).ueberschneidungen).toHaveLength(1);
    expect((await verschieben(dritter?.id)).ueberschneidungen).toHaveLength(2);

    await api.termine.ort({ id: dritter?.id ?? "", ort: "Wien" });
    await expect(api.termine.ort({ id: dritter?.id ?? "", ort: null })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    // Abgesagte Termine zählen nicht mehr.
    await api.termine.status({ id: erster?.id ?? "", status: "abgesagt" });
    const nachAbsage = await verschieben(dritter?.id);
    expect(nachAbsage.ueberschneidungen).toHaveLength(1);

    // Entfernt die Praxis einen Ort, bleibt er an alten Terminen erhalten, neu wählbar ist er nicht.
    await api.praxis.orteSpeichern({ orte: [{ name: "Wien" }] });
    await api.termine.ort({ id: erster?.id ?? "", ort: "Eggendorf im Thale" });
    await expect(
      api.termine.ort({ id: dritter?.id ?? "", ort: "Eggendorf im Thale" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("schreibt die Rechnungsadresse des Orts der Sitzungen auf die Honorarnote", async () => {
    const rita = await benutzerAnlegen("rita", "Mag. Rita Rechnung");
    let api = createCaller(await kontextFuer(rita));
    await api.praxis.anlegen({ name: "Praxis Zwei", strasse: "Ring 1", plz: "1010", ort: "Wien" });
    const ktx = await kontextFuer(rita);
    api = createCaller(ktx);
    // Anschrift halb ausgefüllt: abgelehnt; PLZ mit vier Ziffern.
    await expect(
      api.praxis.orteSpeichern({ orte: [{ name: "Wien", strasse: "Heinrichsgasse 3" }] }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      api.praxis.orteSpeichern({
        orte: [{ name: "Wien", strasse: "Heinrichsgasse 3", plz: "10100", ort: "Wien" }],
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await api.praxis.orteSpeichern({
      orte: [
        { name: "Wien", strasse: "Heinrichsgasse 3", plz: "1010", ort: "Wien" },
        {
          name: "Eggendorf im Thale",
          strasse: "Hauptstraße 1",
          plz: "2031",
          ort: "Eggendorf im Thale",
        },
        { name: "Hausbesuch" },
      ],
    });
    expect(await api.praxis.orte()).toEqual(["Wien", "Eggendorf im Thale", "Hausbesuch"]);
    expect((await api.praxis.einstellungen()).ortAnschriften).toEqual({
      Wien: { strasse: "Heinrichsgasse 3", plz: "1010", ort: "Wien" },
      "Eggendorf im Thale": { strasse: "Hauptstraße 1", plz: "2031", ort: "Eggendorf im Thale" },
    });

    const [art] = (await api.praxis.sitzungsarten()).filter((s) => s.name === "Einzelsitzung");
    const { id: patientId } = await api.patienten.anlegen({
      vorname: "Eva",
      nachname: "Egger",
      geburtsdatum: "1985-05-05",
      svNummer: "1237 010180",
      versicherungstraeger: "oegk",
      kontakt: { telefon: "", email: "", strasse: "Feld 2", plz: "2054", ort: "Haugsdorf" },
    });
    const sitzung = async (tag: string, ort: string) => {
      await api.termine.anlegen({
        patientId,
        sitzungsartId: art?.id ?? "",
        beginn: new Date(`${tag}T08:00:00Z`),
        ort,
      });
      const [t] = await api.termine.zeitraum({
        von: new Date(`${tag}T00:00:00Z`),
        bis: new Date(`${tag}T23:00:00Z`),
      });
      await api.termine.status({ id: t?.id ?? "", status: "erledigt" });
      return t?.id ?? "";
    };
    const a = await sitzung("2026-12-01", "Eggendorf im Thale");
    await api.doku.anlegen({
      patientId,
      terminId: a,
      art: "erstgespraech",
      inhalt: "x",
      diagnoseIcd10: ["F32.1"],
    });
    const b = await sitzung("2026-12-08", "Wien");
    const c = await sitzung("2026-12-15", "Hausbesuch");

    const anschrift = async (id: string) => {
      const [note] = await db
        .select()
        .from(schema.honorarnoten)
        .where(eq(schema.honorarnoten.id, id));
      const p = ktx.praxis;
      if (!note || !p) throw new Error("keine Note");
      return JSON.parse(entschluesseln(note.inhaltEnc, p.schluessel, `honorarnoten.inhalt:${id}`))
        .praxis.anschrift;
    };
    // Nach dem Ort der Sitzung.
    expect(
      await anschrift((await api.honorarnoten.ausstellen({ patientId, terminIds: [a] })).id),
    ).toBe("Hauptstraße 1, 2031 Eggendorf im Thale");
    // Mehrere Orte: der letzte mit Anschrift (Hausbesuch hat keine), hier Wien.
    const gemischt = await api.honorarnoten.ausstellen({ patientId, terminIds: [b, c] });
    expect(await anschrift(gemischt.id)).toBe("Heinrichsgasse 3, 1010 Wien");
    // Von Hand gewählt: die Praxisanschrift.
    await api.honorarnoten.stornieren({ id: gemischt.id });
    const praxis = await api.honorarnoten.ausstellen({
      patientId,
      terminIds: [b, c],
      rechnungsort: "praxis",
    });
    expect(await anschrift(praxis.id)).toBe("Ring 1, 1010 Wien");
  });

  it("erinnert ab der 6. Sitzung an den Antrag auf Zuschuss und erstellt ihn als PDF", async () => {
    const zora = await benutzerAnlegen("zora", "Mag. Zora Zuschuss");
    let api = createCaller(await kontextFuer(zora));
    await api.praxis.anlegen({
      name: "Praxis Antrag",
      strasse: "Ring 1",
      plz: "1010",
      ort: "Wien",
    });
    api = createCaller(await kontextFuer(zora));
    const [art] = (await api.praxis.sitzungsarten()).filter((s) => s.name === "Einzelsitzung");
    const { id: patientId } = await api.patienten.anlegen({
      vorname: "Zeno",
      nachname: "Zach",
      geburtsdatum: "1980-02-02",
      svNummer: "1237 010180",
      versicherungstraeger: "oegk",
      kontakt: { telefon: "", email: "", strasse: "Gasse 3", plz: "1100", ort: "Wien" },
    });
    await api.termine.anlegen({
      patientId,
      sitzungsartId: art?.id ?? "",
      beginn: new Date("2026-09-01T08:00:00Z"),
      anzahl: 6,
    });
    const termine = await api.termine.zeitraum({
      von: new Date("2026-09-01"),
      bis: new Date("2026-11-01"),
      patientId,
    });
    expect(termine).toHaveLength(6);
    for (const t of termine.slice(0, 5)) await api.termine.status({ id: t.id, status: "erledigt" });
    expect((await api.patienten.details({ id: patientId })).zuschussAntragFaellig).toBe(false);
    await api.termine.status({ id: termine[5]?.id ?? "", status: "erledigt" });
    expect((await api.patienten.details({ id: patientId })).zuschussAntragFaellig).toBe(true);
    expect(
      (await api.patienten.liste()).find((p) => p.id === patientId)?.zuschussAntragFaellig,
    ).toBe(true);

    await api.doku.anlegen({ patientId, art: "verlauf", inhalt: "x", diagnoseIcd10: ["F32.1"] });
    const pdf = await api.patienten.zuschussantragPdf({ id: patientId });
    expect(pdf.dateiname).toBe("Antrag-Zuschuss-Zach.pdf");
    expect(Buffer.from(pdf.base64, "base64").subarray(0, 4).toString()).toBe("%PDF");

    await api.patienten.zuschussAntragGestellt({ id: patientId, am: "2026-11-02" });
    const danach = await api.patienten.details({ id: patientId });
    expect(danach.zuschussAntragFaellig).toBe(false);
    expect(danach.zuschussAntragAm).toBe("2026-11-02");
  });
});
