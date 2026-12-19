import {
  formatDatum,
  formatEuro,
  type HonorarnoteInhalt,
  ICD10_KATALOG,
  ibanLesbar,
  icd10Liste,
  TRAEGER_NAME,
} from "@lumiva/domain";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { CARLITO_WOFF_BASE64 } from "./schriften/carlito";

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

/**
 * Honorarnote als PDF, A4, aufgebaut wie der Honorarnotenvordruck des ÖBVP
 * (https://www.psychotherapie.at/sites/default/files/downloads/OEBVP-Honorarnotenvordrucke-Muster.pdf),
 * ohne dessen Logo. Vorausgefüllt mit Praxis, Patient, Diagnose, Methode, Behandlungstagen und
 * Betrag; „Versicherter“ und die Anweisung des Kostenzuschusses füllt der Patient von Hand aus.
 */
export async function honorarnotePdf(
  n: HonorarnoteInhalt,
  vermerke: {
    bezahltAm: string | null;
    storniertAm: string | null;
    /** Schon kassierte Beträge, etwa gleich nach der Sitzung (Registrierkasse). */
    zahlungen?: { am: string; betragCent: number; zahlungsart: string }[];
    /** Unterschrift als PNG (transparenter Hintergrund), mit der die Note ausgestellt wurde. */
    unterschrift?: Uint8Array | null;
  },
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(`Honorarnote ${n.nummer}`);
  doc.setAuthor(n.praxis.name);
  doc.setCreator("LUMIVA");
  const BREITE = 595.28;
  const HOEHE = 841.89;
  const seite = doc.addPage([BREITE, HOEHE]);
  const schrift = await doc.embedFont(StandardFonts.Helvetica);
  const fett = await doc.embedFont(StandardFonts.HelveticaBold);
  // Stempel in Carlito, metrisch gleich wie Calibri, wie der Stempel der Praxis.
  const stempelSchrift = await doc.embedFont(Buffer.from(CARLITO_WOFF_BASE64, "base64"), {
    subset: true,
  });
  const stempelGrau = rgb(0.3, 0.3, 0.3);
  const schwarz = rgb(0.1, 0.1, 0.1);
  // Eingetragene Werte etwas dunkelblau, damit sie sich vom Vordruck abheben.
  const wert = rgb(0.08, 0.16, 0.36);
  const rot = rgb(0.7, 0.15, 0.15);

  // Maße nach dem Vordruck (900 Pixel breit): x und y in Pixeln, y von oben.
  const K = BREITE / 900;
  const xp = (px: number) => px * K;
  const yp = (px: number) => HOEHE - px * K;
  type Stil = { groesse?: number; bold?: boolean; farbe?: typeof schwarz };
  const breite = (t: string, o: Stil = {}) =>
    (o.bold ? fett : schrift).widthOfTextAtSize(druckbar(t), o.groesse ?? 10);
  const text = (t: string, x: number, y: number, o: Stil = {}) =>
    seite.drawText(druckbar(t), {
      x: xp(x),
      y: yp(y),
      size: o.groesse ?? 10,
      font: o.bold ? fett : schrift,
      color: o.farbe ?? schwarz,
    });
  const rechtsbuendig = (t: string, xRechts: number, y: number, o: Stil = {}) =>
    text(t, xRechts - breite(t, o) / K, y, o);
  /** Kürzt Text mit „…“, bis er in die Breite (Pixel) passt. */
  const passend = (t: string, maxPx: number, o: Stil = {}) => {
    let k = druckbar(t);
    if (breite(k, o) / K <= maxPx) return k;
    while (k.length > 1 && breite(`${k}…`, o) / K > maxPx) k = k.slice(0, -1);
    return `${k.trimEnd()}…`;
  };
  const punkte = (von: number, bis: number, y: number) =>
    seite.drawLine({
      start: { x: xp(von), y: yp(y) },
      end: { x: xp(bis), y: yp(y) },
      thickness: 0.8,
      color: schwarz,
      dashArray: [0.8, 1.6],
    });
  const strich = (von: number, bis: number, y: number, dicke = 0.8) =>
    seite.drawLine({
      start: { x: xp(von), y: yp(y) },
      end: { x: xp(bis), y: yp(y) },
      thickness: dicke,
      color: schwarz,
    });
  /** Kästchen zum Ankreuzen; y ist die Grundlinie des Texts daneben. */
  const kaestchen = (x: number, y: number, an = false) => {
    seite.drawRectangle({
      x: xp(x),
      y: yp(y) - 0.5,
      width: 8,
      height: 8,
      borderColor: schwarz,
      borderWidth: 0.7,
    });
    if (!an) return;
    for (const [a, b] of [
      [0, 8],
      [8, 0],
    ] as const)
      seite.drawLine({
        start: { x: xp(x) + 1.5, y: yp(y) + a * 0.8125 + 1 },
        end: { x: xp(x) + 6.5, y: yp(y) + b * 0.8125 + 1 },
        thickness: 1.2,
        color: wert,
      });
  };
  const klein = { groesse: 7 } satisfies Stil;
  const eintrag = { farbe: wert, groesse: 10.5 } satisfies Stil;

  // Stempel: Name, Zeilen wie „Praxis für / Psychotherapie / Hypnose“, Rechnungsadresse und
  // Telefon, zentriert untereinander. Die Rechnungsadresse ist die des Orts der Sitzungen.
  const stempelZeilen = [
    { t: n.therapeut.name, g: 13 },
    ...(n.therapeut.stempel ?? n.therapeut.berufsbezeichnung ?? "")
      .split("\n")
      .map((t) => ({ t: t.trim(), g: 11 })),
    { t: n.praxis.anschrift, g: 11 },
    { t: n.praxis.telefon ? `Tel.: ${n.praxis.telefon}` : "", g: 11 },
  ].filter((z) => z.t);
  /**
   * Zeichnet den Stempel zwischen links und rechts (Pixel), letzte Grundlinie bei unten, nicht
   * höher als oben; zu groß wird er verkleinert. Gibt den Rahmen in Punkt zurück.
   */
  const stempel = (links: number, rechts: number, unten: number, oben: number, mitte: boolean) => {
    const zeilenAbstand = 1.12;
    const roh = stempelZeilen.map((z) => ({
      t: druckbar(z.t),
      g: z.g,
      b: stempelSchrift.widthOfTextAtSize(druckbar(z.t), z.g),
    }));
    if (roh.length === 0) return { x: xp(links), y: yp(unten), breite: 0, hoehe: 0 };
    // Höhe von der untersten Grundlinie bis zur Oberkante der ersten Zeile.
    const hoehe =
      roh.slice(1).reduce((s, z) => s + z.g * zeilenAbstand, 0) + (roh[0]?.g ?? 0) * 0.75;
    const breiteMax = Math.max(...roh.map((z) => z.b));
    const f = Math.min(1, (yp(oben) - yp(unten)) / hoehe, (xp(rechts) - xp(links)) / breiteMax);
    const blockBreite = breiteMax * f;
    const x0 = mitte ? (xp(links) + xp(rechts) - blockBreite) / 2 : xp(links);
    // Grundlinien von unten nach oben ermitteln, dann von oben nach unten zeichnen (Textreihenfolge).
    const grundlinien: number[] = [];
    let y = yp(unten);
    for (const z of [...roh].reverse()) {
      grundlinien.unshift(y);
      y += z.g * zeilenAbstand * f;
    }
    roh.forEach((z, i) => {
      seite.drawText(z.t, {
        x: x0 + (blockBreite - z.b * f) / 2,
        y: grundlinien[i] ?? yp(unten),
        size: z.g * f,
        font: stempelSchrift,
        color: stempelGrau,
      });
    });
    return { x: x0, y: yp(unten), breite: blockBreite, hoehe: hoehe * f };
  };

  // Kopf: Ort und Datum, Stampiglie (Praxis und Therapeut), Feld für einen Code.
  const ort = /\d{4}\s+(.+)$/.exec(n.praxis.anschrift)?.[1]?.trim() ?? "";
  rechtsbuendig(
    [ort, formatDatum(n.ausstellungsdatum)].filter(Boolean).join(", "),
    880,
    82,
    eintrag,
  );
  punkte(615, 880, 88);
  text("Ort, Datum der Ausstellung", 615, 101, klein);

  stempel(43, 420, 128, 30, false);
  punkte(43, 420, 135);
  text("Stampiglie des Psychotherapeuten", 43, 148, klein);

  text("Patient / Code", 618, 172);
  seite.drawRectangle({
    x: xp(748),
    y: yp(195),
    width: xp(880) - xp(748),
    height: xp(57),
    borderColor: schwarz,
    borderWidth: 0.8,
  });

  // Titel
  const titel = "Honorarnote Nr.";
  const titelStil = { groesse: 17 } satisfies Stil;
  const titelX = 455 - (breite(titel, titelStil) / K + 120) / 2;
  text(titel, titelX, 215, titelStil);
  const nrX = titelX + breite(titel, titelStil) / K + 8;
  punkte(nrX, nrX + 112, 217);
  text(n.nummer, nrX + 4, 213, { ...eintrag, bold: true, groesse: 12 });
  const unter = "für psychotherapeutische Behandlungen";
  text(unter, 455 - breite(unter, { groesse: 12 }) / K / 2, 245, { groesse: 12 });
  if (vermerke.storniertAm) {
    const storno = `STORNIERT am ${formatDatum(vermerke.storniertAm)}`;
    text(storno, 455 - breite(storno, { groesse: 14, bold: true }) / K / 2, 278, {
      groesse: 14,
      bold: true,
      farbe: rot,
    });
  }

  // Patient und Versicherter: Familienname, Vorname, VSNR (sonst Geburtsdatum)
  const personZeile = (y: number, werte?: [string, string, string]) => {
    if (werte) {
      text(passend(werte[0], 320, eintrag), 190, y - 5, eintrag);
      text(passend(werte[1], 200, eintrag), 520, y - 5, eintrag);
      rechtsbuendig(werte[2], 880, y - 5, eintrag);
    }
    punkte(190, 880, y);
    text("Familienname", 190, y + 13, klein);
    text("Vorname", 520, y + 13, klein);
    rechtsbuendig("VSNR (Geburtsdatum)", 880, y + 13, klein);
  };
  text("Patient:", 43, 315);
  personZeile(318, [
    n.patient.nachname,
    n.patient.vorname,
    n.patient.svNummer
      ? `${n.patient.svNummer} (${formatDatum(n.patient.geburtsdatum)})`
      : formatDatum(n.patient.geburtsdatum),
  ]);
  text("Adresse:", 43, 370);
  if (n.patient.anschrift) text(passend(n.patient.anschrift, 680, eintrag), 190, 367, eintrag);
  punkte(190, 880, 372);
  text("Versicherter:", 43, 425);
  text("(wenn Patient", 43, 440, { groesse: 8 });
  text("Angehöriger)", 43, 452, { groesse: 8 });
  personZeile(428);

  // Diagnose und Methode
  text("Diagnose:", 43, 500);
  const codes = icd10Liste(n.diagnoseIcd10);
  const katalog = codes.length === 1 ? ICD10_KATALOG.find((e) => e.code === codes[0]) : undefined;
  const diagnose = katalog ? `${katalog.code} ${katalog.text}` : codes.join(", ");
  if (diagnose) text(passend(diagnose, 680, eintrag), 190, 497, eintrag);
  punkte(190, 880, 502);
  text("Behandlungs-", 43, 538);
  text("methode:", 43, 555);
  if (n.therapeut.behandlungsmethode)
    text(passend(n.therapeut.behandlungsmethode, 680, eintrag), 190, 552, eintrag);
  punkte(190, 880, 557);

  // Sitzungen: Einzel (LUMIVA rechnet Einzelsitzungen ab), Dauer, Behandlungstage
  text("Sitzungen:", 43, 593);
  kaestchen(228, 593, true);
  text("Einzel", 250, 593);
  kaestchen(308, 593);
  text("Gruppe", 330, 593);
  kaestchen(398, 593);
  text("Gespräch mit Angehörigen", 420, 593);
  const dauern = new Set(n.sitzungen.map((s) => s.dauerMinuten));
  text("Dauer je Sitzung", 655, 593);
  punkte(772, 822, 595);
  if (dauern.size === 1) rechtsbuendig(String([...dauern][0]), 815, 591, eintrag);
  text("Minuten", 828, 593);

  text("Behandlungstage:", 43, 633);
  const tage = n.sitzungen.map(
    (s) => formatDatum(s.datum) + (s.bezeichnung.startsWith("Ausfallhonorar") ? " (Ausfall)" : ""),
  );
  // Zwei Zeilen wie im Vordruck; passen nicht alle Tage hinein, folgt ein Beiblatt.
  const zeilen: string[] = [""];
  for (const tag of tage) {
    const letzte = zeilen.length - 1;
    const probe = zeilen[letzte] ? `${zeilen[letzte]}, ${tag}` : tag;
    if (breite(probe, eintrag) / K <= 680) zeilen[letzte] = probe;
    else zeilen.push(tag);
  }
  const beiblatt = zeilen.length > 2;
  if (beiblatt) {
    text(`${tage.length} Behandlungstage, siehe Beiblatt`, 190, 630, eintrag);
  } else {
    zeilen.forEach((z, i) => {
      text(z, 190, 630 + i * 57, eintrag);
    });
  }
  punkte(190, 880, 635);
  punkte(190, 880, 692);

  const preise = new Set(n.sitzungen.map((s) => s.honorarCent));
  const euroOhneZeichen = (cent: number) => formatEuro(cent).replace(/\s*€\s*/, "");
  punkte(190, 290, 745);
  rechtsbuendig(String(n.sitzungen.length), 285, 741, eintrag);
  text("Sitzungen à €", 295, 743);
  punkte(410, 510, 745);
  if (preise.size === 1) rechtsbuendig(euroOhneZeichen([...preise][0] ?? 0), 505, 741, eintrag);

  text("Gesamtbetrag €", 280, 798);
  strich(415, 508, 800, 1.6);
  rechtsbuendig(euroOhneZeichen(n.summeCent), 505, 794, { ...eintrag, bold: true });
  // Befreiung für Heilbehandlungen, § 6 Abs. 1 Z 19 UStG.
  text("umsatzsteuerbefreit gemäß § 6 Abs. 1 Z 19 UStG", 530, 797, { groesse: 7.5 });

  // Zahlung: bezahlt (bar oder Karte, auch einzeln kassiert) oder Überweisung auf die Praxis.
  // Die ÖGK erstattet nur gegen die bezahlte Honorarnote (https://oegk.at/psyche).
  const gezahlt = vermerke.zahlungen ?? [];
  const gezahltCent = gezahlt.reduce((s, z) => s + z.betragCent, 0);
  const bezahltAm =
    vermerke.bezahltAm ??
    (gezahlt.length > 0 && gezahltCent >= n.summeCent ? (gezahlt.at(-1)?.am ?? null) : null);
  const ueberweisung = !bezahltAm && !vermerke.storniertAm && !!n.praxis.iban;
  kaestchen(43, 838, !!bezahltAm);
  text("Betrag dankend erhalten", 65, 838);
  kaestchen(43, 871);
  text("Zahlschein ausgefolgt", 65, 871);
  kaestchen(43, 904, ueberweisung);
  text("Überweisung auf:", 65, 904);
  if (ueberweisung && n.praxis.iban) text(ibanLesbar(n.praxis.iban), 205, 902, eintrag);
  punkte(190, 470, 907);
  text("IBAN", 205, 918, klein);
  punkte(190, 470, 948);
  text("BIC", 205, 959, klein);
  // Neben „Betrag dankend erhalten“: schon kassierte Beträge, rechts bleibt Platz für den Stempel.
  const zahlZeilen = [
    gezahlt.length === 1 && gezahlt[0]
      ? `Bezahlt am ${formatDatum(gezahlt[0].am)} (${gezahlt[0].zahlungsart}): ${formatEuro(gezahlt[0].betragCent)}`
      : gezahlt.length > 1
        ? `${gezahlt.length} Zahlungen bis ${formatDatum(gezahlt.at(-1)?.am)}: ${formatEuro(gezahltCent)}`
        : "",
    !bezahltAm && gezahltCent > 0 && gezahltCent < n.summeCent
      ? `Noch offen: ${formatEuro(n.summeCent - gezahltCent)}`
      : "",
  ].filter(Boolean);
  const zahlStil = { groesse: 8, farbe: wert } satisfies Stil;
  zahlZeilen.forEach((z, i) => {
    text(passend(z, 225, zahlStil), 250, 838 + i * 33, zahlStil);
  });

  // Stempel und Unterschrift über der Linie, die Unterschrift quer darüber wie von Hand.
  const rahmen = stempel(500, 880, 940, 812, true);
  if (vermerke.unterschrift) {
    const bild = await doc.embedPng(vermerke.unterschrift);
    // Etwas höher als der Stempel und über die Linie hinaus, wie die Unterschrift auf Papier.
    const f = Math.min((rahmen.hoehe * 1.4) / bild.height, (xp(880) - xp(500)) / bild.width);
    const b = bild.width * f;
    const h = bild.height * f;
    seite.drawImage(bild, {
      x: rahmen.x + rahmen.breite / 2 - b / 2 + rahmen.breite * 0.08,
      y: rahmen.y + rahmen.hoehe / 2 - h / 2 - rahmen.hoehe * 0.2,
      width: b,
      height: h,
    });
  }
  punkte(500, 880, 948);
  text("Stampiglie und Unterschrift des Psychotherapeuten", 500, 961, klein);
  text("am:", 43, 1003);
  if (bezahltAm) text(formatDatum(bezahltAm), 80, 1000, eintrag);
  punkte(75, 235, 1005);

  // Anweisung des Kostenzuschusses: füllt der Patient selbst aus.
  strich(43, 880, 1030, 2.2);
  text("Anweisung des Kostenzuschusses/-ersatzes an (Zutreffendes bitte ankreuzen):", 43, 1066, {
    groesse: 11,
  });
  kaestchen(43, 1118);
  text("Bank:", 65, 1118);
  punkte(118, 470, 1121);
  text("IBAN:", 68, 1158);
  punkte(118, 470, 1161);
  text("BIC:", 68, 1199);
  punkte(118, 470, 1202);
  kaestchen(43, 1238);
  text("Adresse", 65, 1238);
  punkte(500, 880, 1158);
  text("Unterschrift des Patienten", 500, 1171, klein);

  if (beiblatt) {
    // Beiblatt mit allen Behandlungstagen (nur bei Noten über viele Sitzungen).
    let s = doc.addPage([BREITE, HOEHE]);
    let y = 790;
    const zeile = (t: string, x: number, o: Stil = {}) =>
      s.drawText(druckbar(t), {
        x,
        y,
        size: o.groesse ?? 10,
        font: o.bold ? fett : schrift,
        color: o.farbe ?? schwarz,
      });
    zeile(`Beiblatt zur Honorarnote Nr. ${n.nummer}: Behandlungstage`, 56, {
      bold: true,
      groesse: 12,
    });
    y -= 28;
    for (const sitzung of n.sitzungen) {
      if (y < 60) {
        s = doc.addPage([BREITE, HOEHE]);
        y = 790;
      }
      zeile(formatDatum(sitzung.datum), 56, { farbe: wert });
      zeile(passend(sitzung.bezeichnung, 330), 140, { farbe: wert });
      zeile(`${sitzung.dauerMinuten} Min.`, 400, { farbe: wert });
      const betrag = formatEuro(sitzung.honorarCent);
      s.drawText(druckbar(betrag), {
        x: 539 - schrift.widthOfTextAtSize(druckbar(betrag), 10),
        y,
        size: 10,
        font: schrift,
        color: wert,
      });
      y -= 16;
    }
  }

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
