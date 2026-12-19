"use client";
import "@fontsource/carlito/400.css";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { unterschriftEntfernen, unterschriftSpeichern } from "@/server/aktionen";

/** Vorschau des Stempels wie auf der Honorarnote: Carlito (wie Calibri), grau, zentriert. */
export function StempelVorschau({
  name,
  zeilen,
  anschrift,
  telefon,
  unterschrift,
}: {
  name: string;
  zeilen: string;
  anschrift: string;
  telefon: string;
  unterschrift: string | null;
}) {
  return (
    <div className="relative mx-auto w-fit rounded-xl bg-white px-6 py-4 text-center text-[#4d4d4d] leading-tight [font-family:Carlito,Calibri,sans-serif]">
      <p className="text-[17px]">{name}</p>
      {zeilen
        .split("\n")
        .filter((z) => z.trim())
        .map((z) => (
          <p key={z} className="text-[14px]">
            {z}
          </p>
        ))}
      <p className="text-[14px]">{anschrift}</p>
      {telefon && <p className="text-[14px]">Tel.: {telefon}</p>}
      {unterschrift && (
        // biome-ignore lint/performance/noImgElement: data-URL, kein Bild für next/image
        <img
          src={unterschrift}
          alt="Unterschrift"
          // Wie in der PDF: so hoch wie der Stempel und etwas mehr, nicht breiter, leicht nach unten.
          className="pointer-events-none absolute top-[12%] left-[6%] h-[115%] w-full object-contain"
        />
      )}
    </div>
  );
}

/**
 * Stellt eine fotografierte Unterschrift frei: heller Hintergrund wird durchsichtig, das Bild auf
 * die Schrift zugeschnitten und verkleinert. Ergebnis: PNG als Base64 (ohne „data:“).
 */
async function freistellen(datei: File): Promise<string> {
  const bild = await createImageBitmap(datei);
  const f = Math.min(1, 1600 / Math.max(bild.width, bild.height));
  const b = Math.round(bild.width * f);
  const h = Math.round(bild.height * f);
  const c = new OffscreenCanvas(b, h);
  const g = c.getContext("2d");
  if (!g) throw new Error("Bild lässt sich nicht bearbeiten.");
  g.drawImage(bild, 0, 0, b, h);
  const daten = g.getImageData(0, 0, b, h);
  const p = daten.data;
  const hell = (i: number) =>
    0.299 * (p[i] ?? 0) + 0.587 * (p[i + 1] ?? 0) + 0.114 * (p[i + 2] ?? 0);
  // Papierfarbe: Median der Helligkeit am Rand.
  const rand: number[] = [];
  for (let x = 0; x < b; x += 4) rand.push(hell(x * 4), hell(((h - 1) * b + x) * 4));
  for (let y = 0; y < h; y += 4) rand.push(hell(y * b * 4), hell((y * b + b - 1) * 4));
  rand.sort((a, z) => a - z);
  const papier = rand[Math.floor(rand.length / 2)] ?? 255;
  // Blaue Tinte: wie viel blauer als rot und grün. Grauer Stempeldruck hat fast null.
  const blau = (i: number) => (p[i + 2] ?? 0) - ((p[i] ?? 0) + (p[i + 1] ?? 0)) / 2;
  let blauePunkte = 0;
  let kraeftig = 0;
  const tinte = [0, 0, 0];
  for (let i = 0; i < p.length; i += 16) {
    const wert = blau(i);
    if (wert > 40) blauePunkte++;
    // Farbe der Tinte aus den kräftigsten Punkten, nicht aus den mit dem Druck gemischten.
    if (wert > 55) {
      kraeftig++;
      for (const k of [0, 1, 2]) tinte[k] = (tinte[k] ?? 0) + (p[i + k] ?? 0);
    }
  }
  // Ist blaue Tinte zu sehen (etwa Unterschrift über dem Stempel), bleibt nur sie übrig.
  const nurBlau = blauePunkte > p.length / 16 / 4000;
  // Fotos speichern Farbe gröber als Helligkeit: Die Form der Striche kommt aus der Helligkeit,
  // die (weichgezeichnete) Bläue entscheidet nur, welche Striche zur Unterschrift gehören.
  const blauFlaeche = new Float32Array(b * h);
  if (nurBlau) {
    const r = 2;
    const zeile = new Float32Array(b * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < b; x++) {
        let summe = 0;
        for (let d = -r; d <= r; d++)
          summe += blau((y * b + Math.min(b - 1, Math.max(0, x + d))) * 4);
        zeile[y * b + x] = summe / (2 * r + 1);
      }
    for (let y = 0; y < h; y++)
      for (let x = 0; x < b; x++) {
        let summe = 0;
        for (let d = -r; d <= r; d++)
          summe += zeile[Math.min(h - 1, Math.max(0, y + d)) * b + x] ?? 0;
        blauFlaeche[y * b + x] = summe / (2 * r + 1);
      }
  }
  let [x0, y0, x1, y1] = [b, h, -1, -1];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < b; x++) {
      const i = (y * b + x) * 4;
      // Deutlich dunkler als das Papier ist Tinte; weicher Übergang gegen gezackte Ränder.
      const dunkel = (schwelle: number, breite: number) =>
        Math.max(0, Math.min(1, (papier - hell(i) - schwelle) / breite));
      const deckung = nurBlau
        ? dunkel(15, 45) * Math.max(0, Math.min(1, ((blauFlaeche[y * b + x] ?? 0) - 11) / 12))
        : dunkel(35, 70);
      // Blaue Striche in der durchschnittlichen Farbe der Tinte, etwas dunkler: im Foto sind sie
      // dünn und blass, über dem grauen Druck gemischt.
      if (nurBlau && deckung > 0)
        for (const k of [0, 1, 2])
          p[i + k] = Math.round(((tinte[k] ?? 0) / Math.max(1, kraeftig)) * 0.85);
      p[i + 3] = Math.round(deckung * 255);
      if (deckung > 0.3) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
    }
  if (x1 < 0) throw new Error("Auf dem Bild ist keine Unterschrift zu erkennen.");
  g.putImageData(daten, 0, 0);
  const rand2 = Math.round(Math.max(x1 - x0, y1 - y0) * 0.03);
  const [sx, sy] = [Math.max(0, x0 - rand2), Math.max(0, y0 - rand2)];
  const [sb, sh] = [Math.min(b, x1 + rand2) - sx, Math.min(h, y1 + rand2) - sy];
  const z = Math.min(1, 900 / sb);
  const aus = new OffscreenCanvas(Math.round(sb * z), Math.round(sh * z));
  aus.getContext("2d")?.drawImage(c, sx, sy, sb, sh, 0, 0, aus.width, aus.height);
  const blob = await aus.convertToBlob({ type: "image/png" });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let roh = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    roh += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(roh);
}

/** Eigene Unterschrift hochladen (Foto auf weißem Papier), Vorschau, speichern oder entfernen. */
export function UnterschriftHochladen({ vorhanden }: { vorhanden: boolean }) {
  const router = useRouter();
  const [neu, setNeu] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string>();
  const ausfuehren = async (fn: () => Promise<{ fehler?: string } | null>) => {
    setLaeuft(true);
    setFehler(undefined);
    const e = await fn();
    setLaeuft(false);
    if (e?.fehler) return setFehler(e.fehler);
    setNeu(null);
    router.refresh();
  };
  return (
    <div className="flex flex-col gap-3">
      <label className="etikett">
        {vorhanden ? "Neue Unterschrift" : "Unterschrift"}
        <input
          type="file"
          accept="image/*"
          className="eingabe"
          onChange={async (e) => {
            const datei = e.target.files?.[0];
            if (!datei) return;
            setFehler(undefined);
            try {
              setNeu(await freistellen(datei));
            } catch (f) {
              setFehler(f instanceof Error ? f.message : "Das Bild ließ sich nicht lesen.");
            }
          }}
        />
        <span className="font-normal text-muted text-xs">
          Auf weißem Papier unterschreiben und fotografieren, oder ein Foto des Stempels mit blauer
          Unterschrift wählen: Dann bleibt nur die blaue Unterschrift, der Rest wird durchsichtig.
        </span>
      </label>
      {neu && (
        <div className="flex flex-col items-start gap-2">
          {/* biome-ignore lint/performance/noImgElement: data-URL zur Vorschau */}
          <img
            src={`data:image/png;base64,${neu}`}
            alt="Neue Unterschrift"
            className="max-h-28 rounded-lg border border-line bg-white p-2"
          />
          <button
            type="button"
            className="knopf"
            disabled={laeuft}
            onClick={() => ausfuehren(() => unterschriftSpeichern(neu))}
          >
            Unterschrift übernehmen
          </button>
        </div>
      )}
      {vorhanden && !neu && (
        <button
          type="button"
          className="knopf-zweit self-start"
          disabled={laeuft}
          onClick={() => ausfuehren(unterschriftEntfernen)}
        >
          Unterschrift entfernen
        </button>
      )}
      {fehler && (
        <p role="alert" className="text-red-700 text-sm dark:text-red-300">
          {fehler}
        </p>
      )}
    </div>
  );
}
