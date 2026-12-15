/**
 * KI-Unterstützung für die Dokumentation, ausschließlich über selbst betriebene Dienste.
 *
 * Beide laufen auf dem eigenen Server (siehe deploy/ionos): Sprache zu Text mit Whisper über
 * Speaches (OpenAI-kompatible Schnittstelle), Doku-Entwurf mit einem freien Sprachmodell über
 * die Schnittstelle von Ollama. Ohne Konfiguration ist die KI aus;
 * es gibt bewusst keine Voreinstellung auf einen fremden Anbieter.
 *
 * Die Aufnahme wird nur im Arbeitsspeicher verarbeitet und nie gespeichert.
 */

import { request as httpAnfrage } from "node:http";
import { request as httpsAnfrage } from "node:https";
import type { schema } from "@lumiva/db";

export type DokuArt = (typeof schema.eintragArt.enumValues)[number];

export type KiKonfiguration = {
  transkriptionUrl: string;
  transkriptionModell: string;
  sprachmodellUrl: string;
  sprachmodell: string;
};

export function kiKonfiguration(env: NodeJS.ProcessEnv = process.env): KiKonfiguration | null {
  const transkriptionUrl = env.LUMIVA_KI_TRANSKRIPTION_URL;
  const sprachmodellUrl = env.LUMIVA_KI_SPRACHMODELL_URL;
  if (!transkriptionUrl || !sprachmodellUrl) return null;
  return {
    transkriptionUrl: transkriptionUrl.replace(/\/$/, ""),
    transkriptionModell: env.LUMIVA_KI_TRANSKRIPTION_MODELL || "Systran/faster-whisper-medium",
    sprachmodellUrl: sprachmodellUrl.replace(/\/$/, ""),
    sprachmodell: env.LUMIVA_KI_SPRACHMODELL || "qwen2.5:7b-instruct",
  };
}

/** Größte erlaubte Aufnahme: reicht für rund eine Stunde Sprache als Opus. */
export const MAX_AUDIO_BYTES = 40 * 1024 * 1024;

/** Aufgaben-Diktate sind kurz: 5 MB sind bei 32 kbit/s rund 20 Minuten. */
export const MAX_AUFGABEN_AUDIO_BYTES = 5 * 1024 * 1024;

export class KiFehler extends Error {}

/**
 * Eine ganze Sitzung zu transkribieren dauert auf der CPU 15 bis 25 Minuten. fetch() bricht
 * nach 5 Minuten ohne Antwortkopf ab, deshalb hier node:http mit eigener Zeitgrenze.
 */
const ZEITGRENZE_MS = 60 * 60_000;

async function anfrage(url: string, inhalt: Request, dienst: string): Promise<unknown> {
  const body = Buffer.from(await inhalt.arrayBuffer());
  const ziel = new URL(url);
  const senden = ziel.protocol === "https:" ? httpsAnfrage : httpAnfrage;
  return new Promise((erfuellen, ablehnen) => {
    const req = senden(
      ziel,
      {
        method: "POST",
        headers: {
          "content-type": inhalt.headers.get("content-type") ?? "application/octet-stream",
          "content-length": body.byteLength,
        },
        timeout: ZEITGRENZE_MS,
      },
      (res) => {
        const teile: Buffer[] = [];
        res.on("data", (t: Buffer) => teile.push(t));
        res.on("end", () => {
          const status = res.statusCode ?? 0;
          // Nur den Status melden: Die Antwort könnte Teile des Diktats enthalten.
          if (status < 200 || status >= 300) {
            ablehnen(new KiFehler(`Der ${dienst} antwortet mit Fehler ${status}.`));
            return;
          }
          try {
            erfuellen(JSON.parse(Buffer.concat(teile).toString("utf8")));
          } catch {
            ablehnen(new KiFehler(`Der ${dienst} liefert eine ungültige Antwort.`));
          }
        });
        res.on("error", () => ablehnen(new KiFehler(`Der ${dienst} ist nicht erreichbar.`)));
      },
    );
    req.on("timeout", () => req.destroy());
    req.on("error", () => ablehnen(new KiFehler(`Der ${dienst} ist nicht erreichbar.`)));
    req.end(body);
  });
}

export const HINWEIS_DOKU =
  "Dokumentation einer Psychotherapie-Sitzung. Patientin, Patient, Therapie.";
export const HINWEIS_AUFGABEN =
  "Aufgaben einer Psychotherapie-Praxis: Befund, Hausarzt, Rückruf, Termin, Rechnung, ÖGK.";

/** Sprache zu Text (Deutsch). */
export async function transkribieren(
  k: KiKonfiguration,
  audio: Uint8Array,
  mimeType: string,
  /** Fachwortschatz als Hinweis, je nach Verwendung (HINWEIS_DOKU, HINWEIS_AUFGABEN). */
  hinweis: string,
): Promise<string> {
  const form = new FormData();
  const endung = mimeType.includes("mp4") ? "m4a" : mimeType.includes("ogg") ? "ogg" : "webm";
  form.append(
    "file",
    new Blob([audio as Uint8Array<ArrayBuffer>], { type: mimeType }),
    `diktat.${endung}`,
  );
  form.append("model", k.transkriptionModell);
  form.append("language", "de");
  form.append("response_format", "json");
  // Ohne Zufall und mit Sprach-Erkennung (VAD): Whisper erfindet sonst in Pausen gern Sätze
  // („Untertitel im Auftrag des ZDF“), die dann im Entwurf landen.
  form.append("temperature", "0");
  form.append("vad_filter", "true");
  // Der Hinweis verbessert die Erkennung von Fachwörtern, ohne Inhalte vorzugeben.
  form.append("prompt", hinweis);
  const { text } = (await anfrage(
    `${k.transkriptionUrl}/audio/transcriptions`,
    new Request("http://lumiva/", { method: "POST", body: form }),
    "Transkriptionsdienst",
  )) as { text?: string };
  return (text ?? "").trim();
}

const ART_TEXT: Record<DokuArt, string> = {
  erstgespraech: "Erstgespräch",
  verlauf: "Verlaufseintrag",
  abschluss: "Abschlussbericht",
  notiz: "Notiz",
};

const QUELLE = {
  diktat: "Die Quelle ist ihr eigenes Diktat nach der Sitzung.",
  sitzung:
    "Die Quelle ist das Transkript der ganzen Sitzung ohne Sprecherkennzeichnung. Zitiere nicht wörtlich.",
} as const;

const ANWEISUNG = `Du hilfst einer Psychotherapeutin in Österreich bei der Dokumentation (§ 18 PThG 2024).
Fasse die Quelle wirklich zusammen: Verdichte sie auf das Wesentliche, sachlich und knapp auf Deutsch.
Regeln:
- Fasse Themen, Interventionen und Vereinbarungen knapp zusammen. Lass Füllwörter, Wiederholungen
  und Abschweifungen weg. Die Zusammenfassung ist deutlich kürzer als die Quelle.
- Beobachtetes Verhalten und Befinden gibst du nah am Wortlaut wieder, nur gekürzt
  (z. B. „kaum gesprochen, Blick oft zu Boden“). Nicht umdeuten, nicht in Fachbegriffe übersetzen.
- Nur, was in der Quelle gesagt wird. Ergänze, vermute oder erfinde nichts: keine Personen,
  Gegenstände, Daten, Symptome, Methoden, Diagnosen oder Vereinbarungen, die dort nicht stehen.
- Deute weder Stimmung, Tonlage noch Gefühle. Übernimm sie nur, wenn die Quelle sie ausdrücklich nennt.
- Lass keine Ressourcen weg (z. B. unterstützende Personen, Fortschritte, Stärken).
- Bei längeren Quellen gliedere in Abschnitte mit Überschrift (Thema, Befinden und Verlauf,
  Ressourcen, Interventionen, Vereinbarungen) und lass Abschnitte ohne Inhalt weg.
- Auch eine sehr kurze Quelle ergibt mindestens einen Stichpunkt.
- Keine Einleitung und kein Schlusssatz.

Beispiel: Quelle „Also heute ging es eigentlich wieder um die Arbeit, um den Chef, der ihn ständig
kritisiert, ja, und er schläft deswegen schlecht, wacht nachts oft auf. Er hat am Anfang kaum
gesprochen. Seine Schwester hilft ihm gerade sehr. Wir haben dann eine Atemübung gemacht, die hat
ihm gut getan, und er will die jetzt jeden Abend machen.“
Antwort:
- Thema: ständige Kritik durch den Chef, deswegen schlechter Schlaf, nächtliches Aufwachen
- Befinden: anfangs kaum gesprochen
- Ressourcen: Unterstützung durch die Schwester
- Intervention: Atemübung, hat gut getan
- Vereinbarung: Atemübung jeden Abend`;

/**
 * Eine Anfrage an das Sprachmodell über die native Schnittstelle von Ollama, weil nur sie die
 * Kontextlänge setzen lässt. Ohne Zufall (temperature 0). `format`: JSON-Schema der Antwort.
 */
async function chat(
  k: KiKonfiguration,
  a: { system: string; user: string; numCtx: number; format?: object },
): Promise<string> {
  const daten = (await anfrage(
    `${k.sprachmodellUrl}/api/chat`,
    new Request("http://lumiva/", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: k.sprachmodell,
        stream: false,
        format: a.format,
        options: { temperature: 0, num_ctx: a.numCtx },
        messages: [
          { role: "system", content: a.system },
          { role: "user", content: a.user },
        ],
      }),
    }),
    "Sprachmodell-Dienst",
  )) as { message?: { content?: string } };
  return (daten.message?.content ?? "").trim();
}

/** Doku-Entwurf aus dem Transkript. Der Therapeut prüft und speichert selbst. */
export async function dokuEntwurf(
  k: KiKonfiguration,
  transkript: string,
  art: DokuArt,
  modus: keyof typeof QUELLE,
): Promise<string> {
  // Mit der Voreinstellung (2k bis 4k Token) würde ein Sitzungstranskript stillschweigend gekürzt.
  const entwurf = await chat(k, {
    system: `${ANWEISUNG}\n${QUELLE[modus]}`,
    user: `Art des Eintrags: ${ART_TEXT[art]}\n\nQuelle:\n${transkript}`,
    numCtx: 32_768,
  });
  // Liefert das Modell nichts Verwertbares, bleibt die Quelle selbst der Entwurf.
  return /[\p{L}\p{N}]/u.test(entwurf) ? entwurf : transkript;
}

/** Ein Vorschlag aus einem Aufgaben-Diktat. Der Benutzer prüft und übernimmt ihn selbst. */
export type AufgabenVorschlag = { titel: string; faelligAm: string | null };

/** Höchstlänge eines Aufgabentitels (wie aufgaben.anlegen). */
const TITEL_MAX = 200;
const VORSCHLAEGE_MAX = 10;

const AUFGABEN_ANWEISUNG = `Du hilfst in einer psychotherapeutischen Praxis in Österreich, Aufgaben festzuhalten.
Aus einem gesprochenen Diktat machst du eine Liste von Aufgaben.
Regeln:
- Jede Aufgabe ist kurz und klar, im Infinitiv, höchstens 12 Wörter, z. B. „Befund an Hausarzt schicken“.
- Nennt das Diktat mehrere Dinge, wird jedes eine eigene Aufgabe. Eine Sache ergibt eine Aufgabe.
- Fasse zusammen: Lass Füllwörter, Wiederholungen und Begründungen weg. Erfinde nichts dazu und
  lass nichts weg, was zu tun ist. Namen übernimmst du so, wie sie gesagt werden.
- faelligAm nur, wenn das Diktat einen Tag oder eine Frist nennt („morgen“, „bis Freitag“,
  „am 3. Jänner“). Rechne vom heutigen Datum aus und schreibe JJJJ-MM-TT. Sonst null.
- Antworte nur mit dem JSON-Objekt.

Beispiel (heute ist Montag, 2026-12-14): „Ähm, ich muss noch den Befund von Herrn Berger an den
Hausarzt schicken, und bis Freitag die Rechnung für die ÖGK fertig machen, ja, und morgen Frau
Huber zurückrufen wegen dem Termin.“
Antwort: {"aufgaben":[{"titel":"Befund von Herrn Berger an Hausarzt schicken","faelligAm":null},
{"titel":"Rechnung für die ÖGK fertig machen","faelligAm":"2026-12-18"},
{"titel":"Frau Huber wegen Termin zurückrufen","faelligAm":"2026-12-15"}]}`;

/** Antwortformat für Ollama (strukturierte Ausgabe): Das Modell kann nur dieses JSON liefern. */
const AUFGABEN_FORMAT = {
  type: "object",
  properties: {
    aufgaben: {
      type: "array",
      items: {
        type: "object",
        properties: {
          titel: { type: "string" },
          faelligAm: { type: ["string", "null"] },
        },
        required: ["titel", "faelligAm"],
      },
    },
  },
  required: ["aufgaben"],
} as const;

const WOCHENTAG = new Intl.DateTimeFormat("de-AT", { weekday: "long", timeZone: "UTC" });

/** Kürzt auf die Höchstlänge, möglichst an einer Wortgrenze. */
function kuerzen(text: string, max = TITEL_MAX): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const schnitt = t.slice(0, max - 1);
  const leer = schnitt.lastIndexOf(" ");
  return `${(leer > max / 2 ? schnitt.slice(0, leer) : schnitt).trimEnd()}…`;
}

/** Nur echte Kalendertage ab heute; alles andere (auch Vergangenes) fällt weg. */
function faelligkeit(wert: unknown, heute: string): string | null {
  if (typeof wert !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(wert)) return null;
  const d = new Date(`${wert}T12:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== wert) return null;
  return wert >= heute ? wert : null;
}

/**
 * Aufgaben aus einem Diktat: verdichtet und aufgeteilt, mit Fälligkeit, wenn genannt.
 * `heute` ist das Kalenderdatum in Wien (JJJJ-MM-TT), damit „morgen“ stimmt.
 */
export async function aufgabenAusDiktat(
  k: KiKonfiguration,
  transkript: string,
  heute: string,
): Promise<AufgabenVorschlag[]> {
  const wochentag = WOCHENTAG.format(new Date(`${heute}T12:00:00Z`));
  const antwort = await chat(k, {
    system: AUFGABEN_ANWEISUNG,
    user: `Heute ist ${wochentag}, ${heute}.\n\nDiktat:\n${transkript}`,
    // Aufgaben-Diktate sind kurz (höchstens 5 MB, rund 20 Minuten): 8k Token reichen und sparen
    // auf kleinen Servern Arbeitsspeicher.
    numCtx: 8192,
    format: AUFGABEN_FORMAT,
  });
  const roh = (() => {
    try {
      return JSON.parse(antwort) as unknown;
    } catch {
      return null;
    }
  })();
  const liste = (roh as { aufgaben?: unknown } | null)?.aufgaben;
  const vorschlaege = (Array.isArray(liste) ? liste : [])
    .map((a: { titel?: unknown; faelligAm?: unknown }) => ({
      titel: typeof a?.titel === "string" ? kuerzen(a.titel) : "",
      faelligAm: faelligkeit(a?.faelligAm, heute),
    }))
    .filter((a) => /[\p{L}\p{N}]/u.test(a.titel))
    .slice(0, VORSCHLAEGE_MAX);
  // Liefert das Modell nichts Verwertbares, wird das Diktat selbst zur Aufgabe.
  return vorschlaege.length > 0 ? vorschlaege : [{ titel: kuerzen(transkript), faelligAm: null }];
}
