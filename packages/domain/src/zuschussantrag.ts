export type Versicherungstraeger = "oegk" | "bvaeb" | "svs" | "kfa" | "privat" | "sonstige";

/** Anzeigenamen der Versicherungsträger für Oberfläche, App und Honorarnote. */
export const TRAEGER_NAME: Record<string, string> = {
  oegk: "ÖGK",
  bvaeb: "BVAEB",
  svs: "SVS",
  kfa: "KFA",
  privat: "Selbstzahler",
  sonstige: "Sonstige",
} satisfies Record<Versicherungstraeger, string>;

/**
 * Ab dieser Sitzung erinnert LUMIVA an den Antrag auf Zuschuss zur Psychotherapie. Die ÖGK verlangt
 * ab der 11. Sitzung eine Bewilligung (https://www.gesundheitskasse.at/psyche); mit der 6. bleibt
 * genug Zeit für Antrag und Bewilligung. Festgelegt von der Praxis, keine Vorgabe der Kasse.
 */
export const SITZUNG_ZUSCHUSSANTRAG = 6;

/** Ob die Erinnerung an den Antrag angezeigt wird: ab der 6. Sitzung, bis der Antrag gestellt ist. */
export function zuschussAntragFaellig(p: {
  versicherungstraeger: string;
  /** Stattgefundene Sitzungen. */
  sitzungen: number;
  antragGestelltAm: string | null;
}): boolean {
  // Selbstzahler beantragen keinen Zuschuss.
  if (p.versicherungstraeger === "privat") return false;
  return p.antragGestelltAm === null && p.sitzungen >= SITZUNG_ZUSCHUSSANTRAG;
}
