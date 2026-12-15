import { schema } from "@lumiva/db";
import { wienDatum } from "@lumiva/domain";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  aufgabenAusDiktat,
  dokuEntwurf,
  HINWEIS_AUFGABEN,
  HINWEIS_DOKU,
  KiFehler,
  type KiKonfiguration,
  kiKonfiguration,
  MAX_AUDIO_BYTES,
  MAX_AUFGABEN_AUDIO_BYTES,
  transkribieren,
} from "../ki";
import { patientLaden } from "../sichtbarkeit";
import { inPraxis, router, therapeutisch } from "../trpc";
import { protokollieren } from "../werkzeuge";

export const kiRouter = router({
  /** Ist auf diesem Server eine KI eingerichtet? Nur ja/nein, auch für die Assistenz (Aufgaben). */
  verfuegbar: inPraxis.query(() => kiKonfiguration() !== null),

  /**
   * Aufnahme zu Doku-Entwurf. Hier wird nichts gespeichert: die Aufnahme nie, das Transkript
   * nur, wenn der Therapeut es mit dem geprüften Eintrag speichert (doku.anlegen).
   * Den Entwurf prüft und speichert der Therapeut selbst als Doku-Eintrag.
   */
  entwurf: therapeutisch
    .input(
      z.object({
        patientId: z.uuid(),
        art: z.enum(schema.eintragArt.enumValues),
        /** diktat: der Therapeut spricht nach der Sitzung; sitzung: Aufnahme der ganzen Sitzung. */
        modus: z.enum(["diktat", "sitzung"]),
        audio: z.instanceof(Uint8Array).refine((a) => a.byteLength > 0, "Aufnahme ist leer"),
        mimeType: z.string().regex(/^audio\/[\w.+-]+(;.*)?$/),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const k = konfigurationOderFehler();
      if (input.audio.byteLength > MAX_AUDIO_BYTES) {
        throw new TRPCError({ code: "PAYLOAD_TOO_LARGE", message: "Die Aufnahme ist zu lang." });
      }
      const patient = await patientLaden(ctx, input.patientId);
      // Aufnahme einer Sitzung nur mit dokumentierter Einwilligung (DSGVO Art. 9 Abs. 2 lit. a).
      if (input.modus === "sitzung" && !patient.kiAufnahmeEinwilligungAm) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Für die Aufnahme der Sitzung fehlt die Einwilligung des Patienten.",
        });
      }
      // Vor der Verarbeitung protokollieren: Auch ein fehlgeschlagener Versuch ist ein Aktenzugriff.
      await protokollieren(ctx, "ki-entwurf", "patient", patient.id, { modus: input.modus });
      return mitKi(async () => {
        const transkript = await sprache(k, input.audio, input.mimeType, HINWEIS_DOKU);
        const entwurf = await dokuEntwurf(k, transkript, input.art, input.modus);
        return { transkript, entwurf };
      });
    }),

  /**
   * Diktat zu Aufgaben-Vorschlägen: verdichtet, aufgeteilt, mit Fälligkeit, wenn genannt.
   * Gespeichert wird nichts; der Benutzer prüft die Vorschläge und übernimmt sie selbst
   * (aufgaben.anlegenMehrere). Auch für die Assistenz: Aufgaben sind keine Akteninhalte.
   */
  aufgaben: inPraxis
    .input(
      z.object({
        audio: z.instanceof(Uint8Array).refine((a) => a.byteLength > 0, "Aufnahme ist leer"),
        mimeType: z.string().regex(/^audio\/[\w.+-]+(;.*)?$/),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const k = konfigurationOderFehler();
      if (input.audio.byteLength > MAX_AUFGABEN_AUDIO_BYTES) {
        throw new TRPCError({ code: "PAYLOAD_TOO_LARGE", message: "Die Aufnahme ist zu lang." });
      }
      // Ohne Inhalte; das Diktat kann Patienten nennen.
      await protokollieren(ctx, "ki-aufgaben", "aufgabe", null);
      return mitKi(async () => {
        const transkript = await sprache(k, input.audio, input.mimeType, HINWEIS_AUFGABEN);
        // Nur die Vorschläge zurück: Das wörtliche Diktat braucht der Browser nicht.
        return { aufgaben: await aufgabenAusDiktat(k, transkript, wienDatum(new Date())) };
      });
    }),
});

function konfigurationOderFehler(): KiKonfiguration {
  const k = kiKonfiguration();
  if (!k) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Auf diesem Server ist keine KI eingerichtet.",
    });
  }
  return k;
}

/** Transkript oder Fehler, wenn nichts Gesprochenes zu erkennen war. */
async function sprache(...argumente: Parameters<typeof transkribieren>): Promise<string> {
  const transkript = await transkribieren(...argumente);
  if (!transkript) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "In der Aufnahme war keine Sprache zu erkennen.",
    });
  }
  return transkript;
}

/** Fehler der KI-Dienste als „nicht verfügbar“ melden, ohne Inhalte. */
async function mitKi<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof KiFehler) {
      throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: e.message });
    }
    throw e;
  }
}
