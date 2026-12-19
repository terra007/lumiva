import { describe, expect, it } from "vitest";
import { anschriftText, anschriftZerlegen, rechnungsanschrift } from "./index";

describe("anschriftZerlegen", () => {
  it("trennt Straße, PLZ und Ort", () => {
    expect(anschriftZerlegen("Musterstraße 1, 1010 Wien")).toEqual({
      strasse: "Musterstraße 1",
      plz: "1010",
      ort: "Wien",
    });
  });

  it("nimmt das letzte Komma, wenn die Straße selbst eines enthält", () => {
    expect(anschriftZerlegen("Hof 2, Stiege 3, 8010 Graz")).toEqual({
      strasse: "Hof 2, Stiege 3",
      plz: "8010",
      ort: "Graz",
    });
  });

  it("versteht Zeilenumbrüche und fünfstellige PLZ", () => {
    expect(anschriftZerlegen("Hauptstraße 5\n80331 München")).toEqual({
      strasse: "Hauptstraße 5",
      plz: "80331",
      ort: "München",
    });
  });

  it("erkennt nur PLZ und Ort", () => {
    expect(anschriftZerlegen("1020 Wien")).toEqual({ strasse: "", plz: "1020", ort: "Wien" });
  });

  it("lässt Unerkanntes als Straße stehen", () => {
    expect(anschriftZerlegen(" Wien ")).toEqual({ strasse: "Wien", plz: "", ort: "" });
  });
});

describe("anschriftText", () => {
  it("setzt die Felder einzeilig zusammen und lässt Leeres weg", () => {
    expect(anschriftText({ strasse: "Ring 1", plz: "1010", ort: "Wien" })).toBe(
      "Ring 1, 1010 Wien",
    );
    expect(anschriftText({ strasse: "", plz: "1010", ort: "Wien" })).toBe("1010 Wien");
    expect(anschriftText({ strasse: "", plz: "", ort: "" })).toBe("");
  });
});

describe("Rechnungsadresse je Ort", () => {
  const praxis = { strasse: "Ring 1", plz: "1010", ort: "Wien" };
  const orte = {
    Wien: { strasse: "Heinrichsgasse 3", plz: "1010", ort: "Wien" },
    Eggendorf: { strasse: "Hauptstraße 1", plz: "2054", ort: "Eggendorf im Thale" },
    Halb: { strasse: "Gasse 1", plz: "", ort: "" },
  };
  it("nimmt den Ort der (letzten) Sitzung, sonst die Praxis", () => {
    expect(rechnungsanschrift({ praxis, orte, sitzungsorte: ["Eggendorf"] })).toBe(orte.Eggendorf);
    expect(rechnungsanschrift({ praxis, orte, sitzungsorte: ["Eggendorf", "Wien"] })).toBe(
      orte.Wien,
    );
    expect(rechnungsanschrift({ praxis, orte, sitzungsorte: ["Wien", "Halb", null] })).toBe(
      orte.Wien,
    );
    expect(rechnungsanschrift({ praxis, orte, sitzungsorte: [null] })).toBe(praxis);
    expect(rechnungsanschrift({ praxis, orte: {}, sitzungsorte: ["Wien"] })).toBe(praxis);
  });
  it("lässt die Wahl von Hand gelten", () => {
    expect(rechnungsanschrift({ praxis, orte, sitzungsorte: ["Wien"], wahl: "praxis" })).toBe(
      praxis,
    );
    expect(rechnungsanschrift({ praxis, orte, sitzungsorte: ["Wien"], wahl: "Eggendorf" })).toBe(
      orte.Eggendorf,
    );
    expect(rechnungsanschrift({ praxis, orte, sitzungsorte: ["Wien"], wahl: "Halb" })).toBe(praxis);
  });
});
