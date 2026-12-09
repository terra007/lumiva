import { redirect } from "next/navigation";
import { api } from "@/server/lumiva";
import { ZweiFaktorEinrichten } from "./einrichten";

/** Pflichtschritt: ohne Zwei-Faktor-Anmeldung kommt niemand an Akten oder Praxis. */
export default async function ZweiFaktor() {
  const { benutzer, praxis } = await (await api()).praxis.ich();
  if (!benutzer) redirect("/anmelden");
  if (benutzer.zweiFaktor) redirect(praxis ? "/" : "/einrichten");
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-6 px-6 py-16">
      <header className="flex flex-col gap-2">
        <p className="font-semibold text-xl tracking-tight">
          LUMIVA<span className="text-akzent">.</span>
        </p>
        {!praxis && (
          <p className="font-medium text-akzent-text text-xs uppercase tracking-wide">
            Schritt 2 von 3 · Konto absichern
          </p>
        )}
        <h1 className="font-semibold text-2xl tracking-tight md:text-3xl">
          Zwei-Faktor-Anmeldung einrichten
        </h1>
        <p className="text-muted">
          LUMIVA schützt Gesundheitsdaten. Deshalb meldest du dich zusätzlich zum Passwort mit einem
          Code aus einer Authenticator-App an, z. B. Google Authenticator, Microsoft Authenticator
          oder 1Password. Das Einrichten dauert etwa eine Minute.
        </p>
      </header>
      <ZweiFaktorEinrichten email={benutzer.email} />
    </main>
  );
}
