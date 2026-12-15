import { type Datenbank, datenbankVerbinden, schema } from "@lumiva/db";
import { neuerSchluessel } from "@lumiva/db/crypto";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { aufgabenTitelVerschluesseln, createCaller } from "./index";
import { kontextErstellen } from "./kontext";

let db: Datenbank;
const hauptschluessel = neuerSchluessel();
const maria = { id: "maria", name: "Mag. Maria Muster", email: "maria@test.at" };

async function api() {
  const auth = {
    api: { getSession: async () => ({ user: { ...maria, twoFactorEnabled: true } }) },
  } as never;
  return createCaller(
    await kontextErstellen({ db, auth, headers: new Headers(), hauptschluessel }),
  );
}

const protokoll = (aktion: string, objektTyp: string) =>
  db
    .select()
    .from(schema.protokoll)
    .where(and(eq(schema.protokoll.aktion, aktion), eq(schema.protokoll.objektTyp, objektTyp)));

beforeAll(async () => {
  db = await datenbankVerbinden({ art: "pglite" });
  await db.insert(schema.user).values(maria);
  await (await api()).praxis.anlegen({
    name: "Praxis Muster",
    strasse: "Musterstraße 1",
    plz: "1010",
    ort: "Wien",
  });
});

describe("Aufgaben und Protokoll", () => {
  it("speichert den Titel verschlüsselt und protokolliert Änderungen", async () => {
    const lumiva = await api();
    await lumiva.aufgaben.anlegen({ titel: "Befund Psychiatrie anfordern" });
    const [zeile] = await db.select().from(schema.aufgaben);
    expect(zeile?.titel).toBeNull();
    expect(zeile?.titelEnc).toBeTruthy();
    expect(zeile?.titelEnc).not.toContain("Befund");

    const [aufgabe] = await lumiva.aufgaben.liste();
    expect(aufgabe?.titel).toBe("Befund Psychiatrie anfordern");
    expect(aufgabe).not.toHaveProperty("titelEnc");
    await lumiva.aufgaben.erledigen({ id: aufgabe?.id ?? "", erledigt: true });
    await lumiva.aufgaben.loeschen({ id: aufgabe?.id ?? "" });
    for (const aktion of ["angelegt", "liste", "erledigt", "geloescht"])
      expect(await protokoll(aktion, "aufgabe")).toHaveLength(1);
  });

  it("legt mehrere Aufgaben aus einem Diktat auf einmal an, verschlüsselt", async () => {
    const lumiva = await api();
    expect(
      await lumiva.aufgaben.anlegenMehrere({
        aufgaben: [
          { titel: "Frau Huber zurückrufen", faelligAm: "2026-12-15" },
          { titel: "Befund an Hausarzt schicken" },
        ],
      }),
    ).toEqual({ anzahl: 2 });
    const zeilen = await db.select().from(schema.aufgaben);
    expect(zeilen.every((z) => z.titel === null && !z.titelEnc?.includes("Huber"))).toBe(true);
    const offen = await lumiva.aufgaben.liste();
    expect(offen.map((a) => [a.titel, a.faelligAm])).toEqual([
      ["Frau Huber zurückrufen", "2026-12-15"],
      ["Befund an Hausarzt schicken", null],
    ]);
    await expect(lumiva.aufgaben.anlegenMehrere({ aufgaben: [] })).rejects.toThrow();
    for (const a of offen) await lumiva.aufgaben.loeschen({ id: a.id });
  });

  it("verschlüsselt alte Titel im Klartext beim Start", async () => {
    const [praxis] = await db.select().from(schema.praxen);
    await db.insert(schema.aufgaben).values({
      praxisId: praxis?.id ?? "",
      zustaendigId: maria.id,
      titel: "Alte Aufgabe",
    });
    expect(await aufgabenTitelVerschluesseln(db, hauptschluessel)).toBe(1);
    expect(await aufgabenTitelVerschluesseln(db, hauptschluessel)).toBe(0);
    const [zeile] = await db.select().from(schema.aufgaben);
    expect(zeile?.titel).toBeNull();
    expect((await (await api()).aufgaben.liste())[0]?.titel).toBe("Alte Aufgabe");
  });

  it("protokolliert auch das Lesen der Patientenliste", async () => {
    const lumiva = await api();
    await lumiva.patienten.anlegen({
      vorname: "Anna",
      nachname: "Berger",
      geburtsdatum: "1988-04-12",
      svNummer: "1237 010180",
      versicherungstraeger: "oegk",
      kontakt: { telefon: "", email: "", strasse: "Testgasse 2", plz: "1020", ort: "Wien" },
    });
    await lumiva.patienten.liste();
    const [eintrag] = await protokoll("liste", "patient");
    expect(eintrag?.details).toMatchObject({ anzahl: 1 });
  });
});
