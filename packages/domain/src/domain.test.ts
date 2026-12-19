import { describe, expect, it } from "vitest";
import {
  formatEuro,
  formatHonorarnoteNummer,
  ICD10_FORMAT,
  ICD10_KATALOG,
  ibanLesbar,
  istGueltigeSvNummer,
  loeschbarAb,
  SITZUNG_ZUSCHUSSANTRAG,
  vorname,
  wienDatum,
  wienZeit,
  wienZuDate,
  wochenBeginn,
  zuschussAntragFaellig,
} from "./index";

describe("ibanLesbar", () => {
  it("setzt Vierergruppen", () => {
    expect(ibanLesbar("AT611904300234573201")).toBe("AT61 1904 3002 3457 3201");
    expect(ibanLesbar("de89 3704 0044 0532 0130 00")).toBe("DE89 3704 0044 0532 0130 00");
  });
});

describe("formatEuro", () => {
  it("formatiert Cent als Euro nach österreichischer Schreibweise", () => {
    expect(formatEuro(9000).replace(/\s/g, " ")).toBe("€ 90,00");
  });
  it("lehnt Kommabeträge ab", () => {
    expect(() => formatEuro(10.5)).toThrow();
  });
});

describe("formatHonorarnoteNummer", () => {
  it("füllt die laufende Nummer auf vier Stellen auf", () => {
    expect(formatHonorarnoteNummer(2026, 42)).toBe("2026-0042");
    expect(formatHonorarnoteNummer(2026, 12345)).toBe("2026-12345");
  });
  it("lehnt ungültige Werte ab", () => {
    expect(() => formatHonorarnoteNummer(2026, 0)).toThrow();
    expect(() => formatHonorarnoteNummer(26, 1)).toThrow();
  });
});

describe("istGueltigeSvNummer", () => {
  it("akzeptiert eine Nummer mit korrekter Prüfziffer", () => {
    expect(istGueltigeSvNummer("1237 010180")).toBe(true);
  });
  it("lehnt falsche Prüfziffer und falsches Format ab", () => {
    expect(istGueltigeSvNummer("1238 010180")).toBe(false);
    expect(istGueltigeSvNummer("123")).toBe(false);
  });
});

describe("zuschussAntragFaellig", () => {
  const basis = {
    versicherungstraeger: "oegk",
    sitzungen: SITZUNG_ZUSCHUSSANTRAG,
    antragGestelltAm: null,
  };
  it("erinnert ab der 6. Sitzung, bis der Antrag gestellt ist", () => {
    expect(zuschussAntragFaellig({ ...basis, sitzungen: 5 })).toBe(false);
    expect(zuschussAntragFaellig(basis)).toBe(true);
    expect(zuschussAntragFaellig({ ...basis, sitzungen: 12 })).toBe(true);
    expect(zuschussAntragFaellig({ ...basis, antragGestelltAm: "2026-12-01" })).toBe(false);
  });
  it("nicht bei Selbstzahlern", () => {
    expect(zuschussAntragFaellig({ ...basis, versicherungstraeger: "privat" })).toBe(false);
  });
});

describe("loeschbarAb", () => {
  it("rechnet 10 Jahre ab Behandlungsende", () => {
    expect(loeschbarAb("2026-03-15")).toBe("2036-03-15");
  });
  it("löscht einen 29. Februar nie zu früh", () => {
    expect(loeschbarAb("2024-02-29", 1)).toBe("2025-03-01");
  });
  it("lehnt Zeitpunkte statt Kalenderdaten ab", () => {
    expect(() => loeschbarAb("2026-03-15T00:00:00+01:00")).toThrow();
  });
});

describe("Zeit in Wien", () => {
  it("rechnet Winterzeit (UTC+1) und Sommerzeit (UTC+2) richtig um", () => {
    expect(wienZuDate("2026-11-09", "09:00").toISOString()).toBe("2026-11-09T08:00:00.000Z");
    expect(wienZuDate("2026-07-01", "09:00").toISOString()).toBe("2026-07-01T07:00:00.000Z");
  });
  it("liefert Datum und Uhrzeit in Wien", () => {
    const d = new Date("2026-11-08T23:30:00Z");
    expect(wienDatum(d)).toBe("2026-11-09");
    expect(wienZeit(d)).toBe("00:30");
  });
  it("findet den Montag einer Woche", () => {
    expect(wochenBeginn("2026-11-07")).toBe("2026-11-02");
    expect(wochenBeginn("2026-11-02")).toBe("2026-11-02");
    expect(wochenBeginn("2026-11-08")).toBe("2026-11-02");
  });
});

describe("ICD-10-Katalog", () => {
  it("enthält alle gültigen F-Codes der ICD-10 BMASGPK 2026, eindeutig und im richtigen Format", () => {
    const codes = ICD10_KATALOG.map((e) => e.code);
    expect(codes.filter((c) => c.startsWith("F"))).toHaveLength(407);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes.every((c) => ICD10_FORMAT.test(c))).toBe(true);
    // Stichproben aus allen Blöcken, auch selten verwendete
    for (const c of [
      "F00.0",
      "F10.2",
      "F20.0",
      "F32.1",
      "F43.1",
      "F50.0",
      "F60.3",
      "F84.0",
      "F90.0",
      "F99",
    ])
      expect(codes).toContain(c);
    // Dreistellige Überschriften mit Untergruppen sind keine gültigen Codes
    expect(codes).not.toContain("F32");
  });
});

describe("Vorname für die Begrüßung", () => {
  it("nimmt das erste Wort ohne akademische Grade", () => {
    expect(vorname("Laudinas Pongracz Praxis")).toBe("Laudinas");
    expect(vorname("Mag. Lena Hofer")).toBe("Lena");
    expect(vorname("Mag. Dr. Lena Hofer")).toBe("Lena");
    expect(vorname("Univ.-Prof. Dr. Max Muster")).toBe("Max");
    expect(vorname("Lena Hofer, MSc")).toBe("Lena");
    expect(vorname("  Eva  ")).toBe("Eva");
  });
});
