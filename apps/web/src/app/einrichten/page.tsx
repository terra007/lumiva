import { redirect } from "next/navigation";
import { AuthRahmen } from "@/components/auth-rahmen";
import { AnschriftFelder, Feld, Formular } from "@/components/formular";
import { praxisAnlegen } from "@/server/aktionen";
import { api } from "@/server/lumiva";
import { AbmeldenKnopf } from "./abmelden-knopf";

export default async function Einrichten() {
  const lumiva = await api();
  const { benutzer, praxis } = await lumiva.praxis.ich();
  if (!benutzer) redirect("/anmelden");
  if (!benutzer.zweiFaktor) redirect("/zwei-faktor");
  if (praxis) redirect("/");
  // Neue Praxen nur bei der Ersteinrichtung des Servers; danach kein Formular mehr.
  if (!(await lumiva.praxis.anlegenMoeglich())) {
    return (
      <AuthRahmen
        titel={`Hallo, ${benutzer.name}`}
        text="Dein Konto gehört noch zu keiner Praxis. Auf diesem Server lassen sich keine weiteren Praxen anlegen. Bitte wende dich an den Inhaber der Praxis."
      >
        <AbmeldenKnopf />
      </AuthRahmen>
    );
  }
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
            placeholder="AT12 3456 7890 1234 5678"
            hinweis="Für den Überweisungshinweis auf der Honorarnote."
          />
        </Formular>
      </div>
    </AuthRahmen>
  );
}
