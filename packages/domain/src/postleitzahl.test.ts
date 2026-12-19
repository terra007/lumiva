import { describe, expect, it } from "vitest";
import { plzNachschlagen } from "./index";
import verzeichnis from "./plz-at.json";

describe("Postleitzahl nachschlagen", () => {
  it("findet den Postort und die Orte dazu", () => {
    expect(plzNachschlagen(verzeichnis, "1100")).toEqual({ postort: "Wien", orte: ["Wien"] });
    expect(plzNachschlagen(verzeichnis, "8010").postort).toBe("Graz");
    expect(plzNachschlagen(verzeichnis, " 3100 ").postort).toBe("St. Pölten");
    expect(plzNachschlagen(verzeichnis, "9500").postort).toBe("Villach");
  });
  it("lässt den Ort offen, wenn er nicht eindeutig ist, und schlägt die Orte vor", () => {
    const egg = plzNachschlagen(verzeichnis, "2031");
    expect(egg.postort).toBeNull();
    expect(egg.orte).toContain("Eggendorf im Thale");
  });
  it("kennt keine unvollständigen oder fremden Nummern", () => {
    expect(plzNachschlagen(verzeichnis, "103")).toEqual({ postort: null, orte: [] });
    expect(plzNachschlagen(verzeichnis, "0000")).toEqual({ postort: null, orte: [] });
  });
});
