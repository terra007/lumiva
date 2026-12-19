import {
  formatDatum,
  formatEuro,
  type HonorarnoteInhalt,
  TRAEGER_NAME,
  UST_BEFREIUNGSVERMERK,
} from "@lumiva/domain";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";

// Zeichen, die Helvetica (WinAnsi) zusätzlich zu Latin-1 darstellen kann.
const WIN_ANSI_EXTRA = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");
const ERSATZ: Record<string, string> = { ł: "l", Ł: "L", đ: "d", Đ: "D", ı: "i", ħ: "h", Ħ: "H" };

/**
 * Macht Text für die Standardschrift druckbar: z. B. "Kovačević" wird "Kovacevic".
 * Ohne das wirft pdf-lib bei Namen mit Zeichen außerhalb von WinAnsi.
 */
export function druckbar(t: string): string {
  let aus = "";
  for (const z of t) {
    const code = z.codePointAt(0) ?? 0;
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || WIN_ANSI_EXTRA.has(z)) {
      aus += z;
      continue;
    }
    const ohneAkzent = (ERSATZ[z] ?? z).normalize("NFD").replace(/\p{M}/gu, "");
    aus += [...ohneAkzent].every((c) => (c.codePointAt(0) ?? 0) <= 0xff) ? ohneAkzent : "?";
  }
  return aus;
}

/** Honorarnote als PDF, A4, mit allen Angaben für den Kostenzuschuss. */
export async function honorarnotePdf(
  n: HonorarnoteInhalt,
  vermerke: {
    bezahltAm: string | null;
    storniertAm: string | null;
    /** Schon kassierte Beträge, etwa gleich nach jeder Sitzung (Registrierkasse). */
    zahlungen?: { am: string; betragCent: number; zahlungsart: string }[];
  },
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Honorarnote ${n.nummer}`);
  doc.setAuthor(n.praxis.name);
  doc.setCreator("LUMIVA");
  const FORMAT: [number, number] = [595.28, 841.89];
  const OBEN = 790;
  let seite = doc.addPage(FORMAT);
  const schrift = await doc.embedFont(StandardFonts.Helvetica);
  const fett = await doc.embedFont(StandardFonts.HelveticaBold);
  const dunkel = rgb(0.11, 0.14, 0.19);
  const grau = rgb(0.36, 0.39, 0.45);
  const links = 56;
  const rechts = 539;
  let y = OBEN;
  /** Neue Seite, wenn unten weniger als `hoehe` Punkte frei sind. */
  const platz = (hoehe: number) => {
    if (y - hoehe >= 60) return;
    seite = doc.addPage(FORMAT);
    y = OBEN;
  };

  const text = (
    t: string,
    x: number,
    opts: { groesse?: number; bold?: boolean; farbe?: typeof dunkel } = {},
  ) =>
    seite.drawText(druckbar(t), {
      x,
      y,
      size: opts.groesse ?? 10,
      font: opts.bold ? fett : schrift,
      color: opts.farbe ?? dunkel,
    });
  const rechtsbuendig = (
    t: string,
    xRechts: number,
    opts: { groesse?: number; bold?: boolean } = {},
  ) => {
    const breite = (opts.bold ? fett : schrift).widthOfTextAtSize(druckbar(t), opts.groesse ?? 10);
    text(t, xRechts - breite, opts);
  };
  const zeile = () => {
    seite.drawLine({
      start: { x: links, y: y + 4 },
      end: { x: rechts, y: y + 4 },
      thickness: 0.5,
      color: rgb(0.85, 0.84, 0.8),
    });
  };

  // Kopf: Praxis
  text(n.praxis.name, links, { groesse: 14, bold: true });
  y -= 16;
  text(
    n.therapeut.name + (n.therapeut.berufsbezeichnung ? `, ${n.therapeut.berufsbezeichnung}` : ""),
    links,
    { farbe: grau },
  );
  for (const t of [
    n.praxis.anschrift,
    [n.praxis.telefon, n.praxis.email].filter(Boolean).join(" · "),
  ]) {
    if (!t) continue;
    y -= 13;
    text(t, links, { farbe: grau });
  }

  // Empfänger
  y -= 40;
  text(`${n.patient.vorname} ${n.patient.nachname}`, links, { bold: true });
  if (n.patient.anschrift) {
    for (const t of n.patient.anschrift.split(/,\s*|\n/)) {
      y -= 13;
      text(t, links);
    }
  }

  y -= 40;
  text(`Honorarnote Nr. ${n.nummer}`, links, { groesse: 16, bold: true });
  rechtsbuendig(`Datum: ${formatDatum(n.ausstellungsdatum)}`, rechts);

  // Angaben für den Kostenzuschuss
  y -= 26;
  const angaben: [string, string][] = [
    ["Geburtsdatum", formatDatum(n.patient.geburtsdatum)],
    ["Sozialversicherungsnr.", n.patient.svNummer ?? "–"],
    [
      "Versicherungsträger",
      TRAEGER_NAME[n.patient.versicherungstraeger] ?? n.patient.versicherungstraeger,
    ],
    ["Diagnose (ICD-10)", n.diagnoseIcd10 ?? "–"],
  ];
  for (const [k, v] of angaben) {
    text(k, links, { farbe: grau });
    text(v, links + 140);
    y -= 14;
  }

  // Leistungen
  y -= 16;
  text("Datum", links, { bold: true });
  text("Leistung", links + 80, { bold: true });
  rechtsbuendig("Dauer", links + 380, { bold: true });
  rechtsbuendig("Honorar", rechts, { bold: true });
  y -= 6;
  zeile();
  for (const s of n.sitzungen) {
    platz(16);
    y -= 16;
    text(formatDatum(s.datum), links);
    text(s.bezeichnung, links + 80);
    rechtsbuendig(`${s.dauerMinuten} Min.`, links + 380);
    rechtsbuendig(formatEuro(s.honorarCent), rechts);
  }
  platz(120);
  y -= 8;
  zeile();
  y -= 14;
  text(
    `Summe (${n.sitzungen.length} ${n.sitzungen.length === 1 ? "Sitzung" : "Sitzungen"}, Einzelbehandlung)`,
    links,
    { bold: true },
  );
  rechtsbuendig(formatEuro(n.summeCent), rechts, { bold: true });

  // Zahlungsvermerk: Die ÖGK erstattet nur gegen die bezahlte Honorarnote
  // (https://oegk.at/psyche), daher jede Zahlung mit Datum, Art und Betrag.
  const gezahlt = vermerke.zahlungen ?? [];
  const gezahltSumme = gezahlt.reduce((s, z) => s + z.betragCent, 0);
  const offen = Math.max(0, n.summeCent - gezahltSumme);
  for (const z of gezahlt) {
    platz(14);
    y -= 14;
    text(`Bezahlt am ${formatDatum(z.am)} (${z.zahlungsart})`, links);
    rechtsbuendig(formatEuro(z.betragCent), rechts);
  }
  if (gezahlt.length > 0 && !vermerke.bezahltAm && offen > 0) {
    y -= 14;
    text("Noch offen", links, { bold: true });
    rechtsbuendig(formatEuro(offen), rechts, { bold: true });
  }

  y -= 30;
  text(UST_BEFREIUNGSVERMERK, links, { farbe: grau });
  if (n.praxis.iban && !vermerke.bezahltAm && offen > 0) {
    y -= 14;
    text(
      `Bitte überweisen Sie ${gezahlt.length > 0 ? formatEuro(offen) : "den Betrag"} auf IBAN ${n.praxis.iban}, Verwendungszweck ${n.nummer}.`,
      links,
      { farbe: grau },
    );
  }
  if (vermerke.bezahltAm) {
    y -= 24;
    text(`Betrag dankend erhalten am ${formatDatum(vermerke.bezahltAm)}.`, links, { bold: true });
  }
  if (vermerke.storniertAm) {
    y -= 24;
    text(`STORNIERT am ${formatDatum(vermerke.storniertAm)}`, links, {
      groesse: 14,
      bold: true,
      farbe: rgb(0.7, 0.15, 0.15),
    });
  }

  // Unterschrift unten auf der letzten Seite
  if (y < 160) {
    seite = doc.addPage(FORMAT);
  }
  y = 120;
  seite.drawLine({
    start: { x: rechts - 200, y },
    end: { x: rechts, y },
    thickness: 0.5,
    color: grau,
  });
  y -= 12;
  rechtsbuendig("Unterschrift und Stempel", rechts, { groesse: 8 });

  return doc.save();
}

/** Inhalt des Antrags auf Zuschuss zur Psychotherapie, aus Akte und Praxis zusammengestellt. */
export type ZuschussantragInhalt = {
  datum: string;
  praxis: { name: string; anschrift: string; telefon: string | null; email: string | null };
  therapeut: { name: string; berufsbezeichnung: string | null };
  patient: {
    vorname: string;
    nachname: string;
    geburtsdatum: string;
    svNummer: string | null;
    versicherungstraeger: string;
    anschrift: string | null;
  };
  /** Letzte Diagnosen mit Text aus dem ICD-10-Katalog, soweit bekannt. */
  diagnosen: { code: string; text: string | null }[];
  /** Stattgefundene Sitzungen in zeitlicher Reihenfolge. */
  sitzungen: { datum: string; dauerMinuten: number }[];
};

/**
 * Antrag auf Zuschuss zur Psychotherapie als PDF, A4: vorausgefüllt mit Patient, Diagnose und
 * bisherigen Sitzungen; beantragte Sitzungen, Begründung und Unterschriften kommen von Hand dazu.
 * Ein eigenes Formular von LUMIVA, kein amtliches Formular der Kasse.
 */
export async function zuschussantragPdf(a: ZuschussantragInhalt): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle("Antrag auf Zuschuss Psychotherapie");
  doc.setAuthor(a.praxis.name);
  doc.setCreator("LUMIVA");
  const seite = doc.addPage([595.28, 841.89]);
  const schrift = await doc.embedFont(StandardFonts.Helvetica);
  const fett = await doc.embedFont(StandardFonts.HelveticaBold);
  const dunkel = rgb(0.11, 0.14, 0.19);
  const grau = rgb(0.36, 0.39, 0.45);
  const links = 56;
  const rechts = 539;
  let y = 790;
  const text = (
    t: string,
    x: number,
    opts: { groesse?: number; bold?: boolean; farbe?: typeof dunkel } = {},
  ) =>
    seite.drawText(druckbar(t), {
      x,
      y,
      size: opts.groesse ?? 10,
      font: opts.bold ? fett : schrift,
      color: opts.farbe ?? dunkel,
    });
  const linie = (von: number, bis: number) =>
    seite.drawLine({
      start: { x: von, y: y - 3 },
      end: { x: bis, y: y - 3 },
      thickness: 0.5,
      color: grau,
    });
  /** Bricht Text auf die Breite um, damit lange Diagnosen und Sitzungslisten nicht überstehen. */
  const umbrechen = (t: string, breite: number): string[] => {
    const zeilen: string[] = [];
    let aktuell = "";
    for (const wort of druckbar(t).split(" ")) {
      const probe = aktuell ? `${aktuell} ${wort}` : wort;
      if (aktuell && schrift.widthOfTextAtSize(probe, 10) > breite) {
        zeilen.push(aktuell);
        aktuell = wort;
      } else aktuell = probe;
    }
    if (aktuell) zeilen.push(aktuell);
    return zeilen;
  };
  const abschnitt = (titel: string) => {
    y -= 26;
    text(titel, links, { bold: true, groesse: 11 });
    y -= 16;
  };
  const angabe = (k: string, v: string) => {
    text(k, links, { farbe: grau });
    const zeilen = umbrechen(v, rechts - links - 150);
    for (const [i, z] of zeilen.entries()) {
      if (i > 0) y -= 13;
      text(z, links + 150);
    }
    y -= 15;
  };

  // Kopf: Praxis und Therapeut
  text(a.praxis.name, links, { groesse: 14, bold: true });
  y -= 16;
  text(
    a.therapeut.name + (a.therapeut.berufsbezeichnung ? `, ${a.therapeut.berufsbezeichnung}` : ""),
    links,
    {
      farbe: grau,
    },
  );
  for (const t of [
    a.praxis.anschrift,
    [a.praxis.telefon, a.praxis.email].filter(Boolean).join(" · "),
  ]) {
    if (!t) continue;
    y -= 13;
    text(t, links, { farbe: grau });
  }

  y -= 36;
  text(
    `An: ${TRAEGER_NAME[a.patient.versicherungstraeger] ?? a.patient.versicherungstraeger}`,
    links,
  );
  y -= 30;
  text("Antrag auf Zuschuss Psychotherapie", links, { groesse: 16, bold: true });
  const datum = `Datum: ${formatDatum(a.datum)}`;
  text(datum, rechts - schrift.widthOfTextAtSize(druckbar(datum), 10), {});

  abschnitt("Patient");
  angabe("Name", `${a.patient.vorname} ${a.patient.nachname}`);
  angabe("Geburtsdatum", formatDatum(a.patient.geburtsdatum));
  angabe("Sozialversicherungsnr.", a.patient.svNummer || "–");
  angabe("Anschrift", a.patient.anschrift || "–");

  abschnitt("Diagnose (ICD-10)");
  if (a.diagnosen.length === 0) angabe("Diagnose", "–");
  for (const d of a.diagnosen) angabe(d.code, d.text ?? "");

  abschnitt("Bisherige Behandlung");
  const [erste] = a.sitzungen;
  angabe("Beginn", erste ? formatDatum(erste.datum) : "–");
  angabe("Setting", "Einzeltherapie");
  // Bis zwölf Sitzungen mit Datum, darüber der Zeitraum, damit alles auf eine Seite passt.
  const letzte = a.sitzungen.at(-1);
  angabe(
    "Sitzungen bisher",
    a.sitzungen.length === 0
      ? "0"
      : a.sitzungen.length <= 12
        ? `${a.sitzungen.length}: ${a.sitzungen.map((s) => formatDatum(s.datum)).join(", ")}`
        : `${a.sitzungen.length} (${formatDatum(erste?.datum ?? "")} bis ${formatDatum(letzte?.datum ?? "")})`,
  );

  abschnitt("Beantragt");
  for (const k of ["Weitere Sitzungen", "Frequenz"]) {
    text(k, links, { farbe: grau });
    linie(links + 150, links + 330);
    y -= 22;
  }
  text("Begründung und Behandlungsziele", links, { farbe: grau });
  y -= 22;
  for (let i = 0; i < 6; i++) {
    linie(links, rechts);
    y -= 22;
  }

  // Unterschriften
  y = Math.min(y - 20, 140);
  linie(links, links + 200);
  linie(rechts - 200, rechts);
  y -= 14;
  text("Ort, Datum und Unterschrift des Patienten", links, { groesse: 8, farbe: grau });
  const unter = "Unterschrift und Stempel des Therapeuten";
  text(unter, rechts - schrift.widthOfTextAtSize(unter, 8), { groesse: 8, farbe: grau });

  return doc.save();
}
