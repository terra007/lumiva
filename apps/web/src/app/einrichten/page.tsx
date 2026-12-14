import { redirect } from "next/navigation";
import { AuthRahmen } from "@/components/auth-rahmen";
import { AnschriftFelder, Feld, Formular } from "@/components/formular";
import { praxisAnlegen } from "@/server/aktionen";
import { api } from "@/server/lumiva";

export default async function Einrichten() {
  const { benutzer, praxis } = await (await api()).praxis.ich();
  if (!benutzer) redirect("/anmelden");
  if (!benutzer.zweiFaktor) redirect("/zwei-faktor");
  if (praxis) redirect("/");
  return (
    <AuthRahmen
      breit
      oberzeile="Schritt 3 von 3 · Praxis anlegen"
      titel={`Willkommen, ${benutzer.name}`}
      text="Lege deine Praxis an. Diese Angaben erscheinen auf deinen Honorarnoten und lassen sich später ändern."
    >
      <div className="karte">
        <Formular aktion={praxisAnlegen} knopf="Praxis anlegen">
          <Feld
            name="name"
            label="Name der Praxis"
            pflicht
            placeholder="Praxis für Psychotherapie Muster"
          />
          <AnschriftFelder pflicht />
          <Feld
            name="berufsbezeichnung"
            label="Deine Berufsbezeichnung"
            placeholder="Psychotherapeut (Verhaltenstherapie)"
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Feld name="telefon" label="Telefon" typ="tel" />
            <Feld name="email" label="E-Mail" typ="email" />
          </div>
          <Feld
            name="iban"
            label="IBAN"
            hinweis="Für den Überweisungshinweis auf der Honorarnote."
          />
        </Formular>
      </div>
    </AuthRahmen>
  );
}
