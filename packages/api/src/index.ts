import type { inferRouterInputs, inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "./router";
import { appRouter } from "./router";
import { createCallerFactory } from "./trpc";

export {
  type Auth,
  authErstellen,
  type MailSenden,
  PASSWORT_LINK_MINUTEN,
  REGISTRIERUNG_GESCHLOSSEN,
  registrierungMoeglich,
} from "./auth";
export { ZAHLUNGSARTEN, type Zahlungsart } from "./hellocash";
export { kontextErstellen } from "./kontext";
export { type AppRouter, appRouter } from "./router";
export { aufgabenTitelVerschluesseln } from "./routers/aufgaben";
export type { Patient } from "./routers/patienten";
export { VERSICHERUNGSTRAEGER } from "./routers/patienten";
export { type Kontext, nutzerMeldung, type Rolle, ZWEI_FAKTOR_FEHLT } from "./trpc";
/** Antworten aller Prozeduren, z. B. `Ausgaben["termine"]["zeitraum"]` für die App. */
export type Ausgaben = inferRouterOutputs<AppRouter>;
export type Eingaben = inferRouterInputs<AppRouter>;
export const createCaller = createCallerFactory(appRouter);
