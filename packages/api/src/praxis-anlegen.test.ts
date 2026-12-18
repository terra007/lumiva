import { type Datenbank, datenbankVerbinden, schema } from "@lumiva/db";
import { neuerSchluessel } from "@lumiva/db/crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { createCaller } from "./index";
import { kontextErstellen } from "./kontext";

let db: Datenbank;
const hauptschluessel = neuerSchluessel();
const erster = { id: "erster", name: "Mag. Erster", email: "erster@test.at" };
const zweiter = { id: "zweiter", name: "Mag. Zweiter", email: "zweiter@test.at" };

async function api(user: typeof erster) {
  const auth = {
    api: { getSession: async () => ({ user: { ...user, twoFactorEnabled: true } }) },
  } as never;
  return createCaller(
    await kontextErstellen({ db, auth, headers: new Headers(), hauptschluessel }),
  );
}

const praxis = { name: "Praxis", strasse: "Ring 1", plz: "1010", ort: "Wien" };

beforeAll(async () => {
  db = await datenbankVerbinden({ art: "pglite" });
  await db.insert(schema.user).values([erster, zweiter]);
});

describe("Praxis anlegen", () => {
  it("geht nur bei der Ersteinrichtung, danach für niemanden mehr", async () => {
    expect(await (await api(erster)).praxis.anlegenMoeglich()).toBe(true);
    await (await api(erster)).praxis.anlegen(praxis);

    const andere = await api(zweiter);
    expect(await andere.praxis.anlegenMoeglich()).toBe(false);
    await expect(andere.praxis.anlegen({ ...praxis, name: "Zweite Praxis" })).rejects.toMatchObject(
      { code: "FORBIDDEN" },
    );
    expect(await db.select().from(schema.praxen)).toHaveLength(1);
  });
});
