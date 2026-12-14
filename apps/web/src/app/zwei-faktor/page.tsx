import { redirect } from "next/navigation";
import { AuthRahmen } from "@/components/auth-rahmen";
import { api } from "@/server/lumiva";
import { ZweiFaktorEinrichten } from "./einrichten";

/** Pflichtschritt: ohne Zwei-Faktor-Anmeldung kommt niemand an Akten oder Praxis. */
export default async function ZweiFaktor() {
  const { benutzer, praxis } = await (await api()).praxis.ich();
  if (!benutzer) redirect("/anmelden");
  if (benutzer.zweiFaktor) redirect(praxis ? "/" : "/einrichten");
  return (
    <AuthRahmen
      breit
      oberzeile={praxis ? undefined : "Schritt 2 von 3 · Konto absichern"}
      titel="Zwei-Faktor-Anmeldung einrichten"
      text="LUMIVA schützt Gesundheitsdaten. Deshalb meldest du dich zusätzlich zum Passwort mit einem Code aus einer Authenticator-App an, z. B. Google Authenticator, Microsoft Authenticator oder 1Password. Das Einrichten dauert etwa eine Minute."
    >
      <ZweiFaktorEinrichten email={benutzer.email} />
    </AuthRahmen>
  );
}
