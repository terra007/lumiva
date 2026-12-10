import type { Ausgaben } from "@lumiva/api";
import type { QueryClient } from "@tanstack/react-query";
import type { useTRPC } from "./trpc";

export type Termin = Ausgaben["termine"]["zeitraum"][number];

/** Nach einer Änderung an Terminen: Kalender, Heute und Patienten (Sitzungszahl) neu laden. */
export function termineNeuLaden(qc: QueryClient, trpc: ReturnType<typeof useTRPC>) {
  return Promise.all([
    qc.invalidateQueries(trpc.termine.pathFilter()),
    qc.invalidateQueries(trpc.uebersicht.pathFilter()),
    qc.invalidateQueries(trpc.patienten.pathFilter()),
  ]);
}
