import { describe, expect, it } from "vitest";
import { monatsBeginn, nebeneinander, ueberschneiden, ueberschneidungen } from "./index";

const t = (von: string, bis: string, id = von) => ({
  id,
  beginn: new Date(`2026-12-14T${von}:00Z`),
  ende: new Date(`2026-12-14T${bis}:00Z`),
});

describe("Überschneidung von Terminen", () => {
  it("erkennt teilweise und vollständige Überschneidung", () => {
    expect(ueberschneiden(t("09:00", "09:50"), t("09:30", "10:20"))).toBe(true);
    expect(ueberschneiden(t("09:00", "10:40"), t("09:10", "09:20"))).toBe(true);
    expect(ueberschneiden(t("09:00", "09:50"), t("09:00", "09:50"))).toBe(true);
  });

  it("lässt direkt anschließende Termine zu", () => {
    expect(ueberschneiden(t("09:00", "09:50"), t("09:50", "10:40"))).toBe(false);
    expect(ueberschneiden(t("10:00", "10:50"), t("09:00", "10:00"))).toBe(false);
  });

  it("liefert die betroffenen bestehenden Termine nach Beginn, auch für eine Serie", () => {
    const bestehend = [
      t("11:00", "11:50", "b"),
      t("08:00", "08:50", "a"),
      t("13:00", "13:50", "c"),
    ];
    const neu = [t("08:30", "09:20"), t("11:40", "12:30")];
    expect(ueberschneidungen(neu, bestehend).map((b) => b.id)).toEqual(["a", "b"]);
    expect(ueberschneidungen([t("10:00", "10:50")], bestehend)).toEqual([]);
  });
});

describe("Monatsbeginn", () => {
  it("springt auf den Ersten und über Jahresgrenzen", () => {
    expect(monatsBeginn("2026-12-14")).toBe("2026-12-01");
    expect(monatsBeginn("2026-12-14", 1)).toBe("2027-01-01");
    expect(monatsBeginn("2026-01-31", -1)).toBe("2025-12-01");
    expect(monatsBeginn("2026-03-31", -1)).toBe("2026-02-01");
  });
});

describe("Termine nebeneinander", () => {
  it("teilt sich überschneidende Termine auf Spalten auf, andere bleiben breit", () => {
    const lage = nebeneinander([
      t("09:00", "09:50", "a"),
      t("09:00", "09:50", "b"),
      t("09:30", "10:20", "c"),
      t("11:00", "11:50", "d"),
    ]).map(({ id, spalte, spalten }) => [id, spalte, spalten]);
    expect(lage).toEqual([
      ["a", 0, 3],
      ["b", 1, 3],
      ["c", 2, 3],
      ["d", 0, 1],
    ]);
  });

  it("nutzt frei gewordene Spalten wieder", () => {
    const lage = nebeneinander([
      t("09:00", "10:40", "lang"),
      t("09:00", "09:50", "a"),
      t("09:50", "10:40", "b"),
    ]).map(({ id, spalte, spalten }) => [id, spalte, spalten]);
    expect(lage).toEqual([
      ["lang", 0, 2],
      ["a", 1, 2],
      ["b", 1, 2],
    ]);
  });
});
