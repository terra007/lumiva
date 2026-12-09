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
export { kontextErstellen } from "./kontext";
export { type AppRouter, appRouter } from "./router";
export type { Patient } from "./routers/patienten";
export { VERSICHERUNGSTRAEGER } from "./routers/patienten";
export { demoCheckout, demoCheckoutBezahlen, demoErlaubt } from "./sumup-demo";
export { type Kontext, nutzerMeldung, type Rolle, ZWEI_FAKTOR_FEHLT } from "./trpc";
export { onlineZahlungStarten, sumupWebhook, type Zahlseite, zahlseiteLaden } from "./zahlungen";
export const createCaller = createCallerFactory(appRouter);
