import { randomUUID } from "node:crypto";
import { type Datenbank, schema } from "@lumiva/db";
import { datenschluesselEntpacken, verschluesseln } from "@lumiva/db/crypto";
import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { patientLaden } from "../sichtbarkeit";
import { inPraxis, router } from "../trpc";
import { dec, enc, patientName, protokollieren } from "../werkzeuge";

type Aufgabe = typeof schema.aufgaben.$inferSelect;

/** Titel lesen: verschlüsselt, oder bei alten Aufgaben noch im Klartext bis zum nächsten Start. */
function titelLesen(praxis: Parameters<typeof dec>[0], a: Aufgabe): string {
  return a.titelEnc ? dec(praxis, "aufgaben.titel", a.id, a.titelEnc) : (a.titel ?? "");
}

export const aufgabenRouter = router({
  liste: inPraxis
    .input(
      z.object({ erledigt: z.boolean().default(false), patientId: z.uuid().optional() }).optional(),
    )
    .query(async ({ ctx, input }) => {
      const zeilen = await ctx.db
        .select({
          aufgabe: schema.aufgaben,
          vornameEnc: schema.patienten.vornameEnc,
          nachnameEnc: schema.patienten.nachnameEnc,
        })
        .from(schema.aufgaben)
        .leftJoin(schema.patienten, eq(schema.patienten.id, schema.aufgaben.patientId))
        .where(
          and(
            eq(schema.aufgaben.praxisId, ctx.praxis.id),
            eq(schema.aufgaben.zustaendigId, ctx.benutzer.id),
            input?.erledigt
              ? isNotNull(schema.aufgaben.erledigtAm)
              : isNull(schema.aufgaben.erledigtAm),
            input?.patientId ? eq(schema.aufgaben.patientId, input.patientId) : undefined,
          ),
        )
        .orderBy(
          input?.erledigt ? desc(schema.aufgaben.erledigtAm) : asc(schema.aufgaben.faelligAm),
        );
      await protokollieren(ctx, "liste", "aufgabe", input?.patientId ?? null, {
        anzahl: zeilen.length,
      });
      return zeilen.map(({ aufgabe, vornameEnc, nachnameEnc }) => {
        const { titelEnc: _, ...rest } = aufgabe;
        return {
          ...rest,
          titel: titelLesen(ctx.praxis, aufgabe),
          patientName:
            aufgabe.patientId && vornameEnc && nachnameEnc
              ? patientName(ctx.praxis, aufgabe.patientId, vornameEnc, nachnameEnc)
              : null,
        };
      });
    }),

  anlegen: inPraxis
    .input(
      z.object({
        titel: z.string().trim().min(1).max(200),
        faelligAm: z.iso.date().optional(),
        patientId: z.uuid().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (input.patientId) await patientLaden(ctx, input.patientId);
      const id = randomUUID();
      await ctx.db.insert(schema.aufgaben).values({
        id,
        praxisId: ctx.praxis.id,
        zustaendigId: ctx.benutzer.id,
        titelEnc: enc(ctx.praxis, "aufgaben.titel", id, input.titel),
        faelligAm: input.faelligAm ?? null,
        patientId: input.patientId ?? null,
      });
      await protokollieren(ctx, "angelegt", "aufgabe", id, { mitPatient: !!input.patientId });
    }),

  erledigen: inPraxis
    .input(z.object({ id: z.uuid(), erledigt: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const r = await ctx.db
        .update(schema.aufgaben)
        .set({ erledigtAm: input.erledigt ? new Date() : null })
        .where(
          and(
            eq(schema.aufgaben.id, input.id),
            eq(schema.aufgaben.praxisId, ctx.praxis.id),
            eq(schema.aufgaben.zustaendigId, ctx.benutzer.id),
          ),
        )
        .returning({ id: schema.aufgaben.id });
      if (r.length === 0) throw new TRPCError({ code: "NOT_FOUND" });
      await protokollieren(ctx, input.erledigt ? "erledigt" : "wieder_offen", "aufgabe", input.id);
    }),

  loeschen: inPraxis.input(z.object({ id: z.uuid() })).mutation(async ({ ctx, input }) => {
    const r = await ctx.db
      .delete(schema.aufgaben)
      .where(
        and(
          eq(schema.aufgaben.id, input.id),
          eq(schema.aufgaben.praxisId, ctx.praxis.id),
          eq(schema.aufgaben.zustaendigId, ctx.benutzer.id),
        ),
      )
      .returning({ id: schema.aufgaben.id });
    if (r.length > 0) await protokollieren(ctx, "geloescht", "aufgabe", input.id);
  }),
});

/**
 * Verschlüsselt Titel alter Aufgaben, die noch im Klartext gespeichert sind (vor 12/2026).
 * Läuft beim Start der Web-App; danach gibt es keinen Klartext mehr.
 */
export async function aufgabenTitelVerschluesseln(
  db: Datenbank,
  hauptschluessel: Buffer,
): Promise<number> {
  const alte = await db
    .select({ aufgabe: schema.aufgaben, schluesselEnc: schema.praxen.datenschluesselEnc })
    .from(schema.aufgaben)
    .innerJoin(schema.praxen, eq(schema.praxen.id, schema.aufgaben.praxisId))
    .where(and(isNotNull(schema.aufgaben.titel), isNull(schema.aufgaben.titelEnc)));
  for (const { aufgabe, schluesselEnc } of alte) {
    const schluessel = datenschluesselEntpacken(schluesselEnc, hauptschluessel, aufgabe.praxisId);
    await db
      .update(schema.aufgaben)
      .set({
        titelEnc: verschluesseln(aufgabe.titel ?? "", schluessel, `aufgaben.titel:${aufgabe.id}`),
        titel: null,
      })
      .where(eq(schema.aufgaben.id, aufgabe.id));
  }
  return alte.length;
}
