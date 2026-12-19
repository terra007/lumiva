import { describe, expect, it } from "vitest";
import { serienTage } from "./index";

describe("Serientermine", () => {
  it("wöchentlich nach Anzahl, Feiertag ausgelassen und hinten angehängt", () => {
    const { tage, ausgelassen } = serienTage({
      start: "2026-12-01",
      abstandWochen: 1,
      ende: { anzahl: 4 },
    });
    // 8.12. Mariä Empfängnis fällt weg, dafür kommt der 29.12. dazu.
    expect(tage).toEqual(["2026-12-01", "2026-12-15", "2026-12-22", "2026-12-29"]);
    expect(ausgelassen).toEqual([{ datum: "2026-12-08", grund: "Mariä Empfängnis" }]);
  });

  it("alle zwei Wochen bis zu einem Enddatum, mit Abwesenheit", () => {
    const { tage, ausgelassen } = serienTage({
      start: "2027-03-02",
      abstandWochen: 2,
      ende: { bis: "2027-04-27" },
      abwesenheiten: [{ von: "2027-03-29", bis: "2027-04-02", grund: "Urlaub" }],
    });
    expect(tage).toEqual(["2027-03-02", "2027-03-16", "2027-04-13", "2027-04-27"]);
    expect(ausgelassen).toEqual([{ datum: "2027-03-30", grund: "Urlaub" }]);
  });

  it("ohne Auslassen, erster Tag bleibt immer, Obergrenzen", () => {
    expect(
      serienTage({ start: "2026-12-08", abstandWochen: 1, ende: { anzahl: 2 }, auslassen: false })
        .tage,
    ).toEqual(["2026-12-08", "2026-12-15"]);
    // Auch mit Auslassen: Der gewählte erste Tag ist ein Feiertag und bleibt.
    expect(serienTage({ start: "2026-12-08", abstandWochen: 1, ende: { anzahl: 1 } }).tage).toEqual(
      ["2026-12-08"],
    );
    expect(
      serienTage({ start: "2026-01-07", abstandWochen: 1, ende: { anzahl: 500 } }).tage,
    ).toHaveLength(52);
    const jahr = serienTage({ start: "2026-01-07", abstandWochen: 4, ende: { bis: "2030-01-01" } });
    expect((jahr.tage.at(-1) ?? "") <= "2027-01-07").toBe(true);
  });
});
