import Link from "next/link";
import { AuthRahmen } from "@/components/auth-rahmen";
import { NeuesPasswort } from "./formular";

/** Ziel des Links aus der E-Mail. better-auth hängt `token` an, oder `error`, wenn er nicht mehr gilt. */
export default async function PasswortNeu({ searchParams }: PageProps<"/passwort-neu">) {
  const { token } = await searchParams;
  if (typeof token !== "string" || !token) {
    return (
      <AuthRahmen
        titel="Link nicht mehr gültig"
        text="Der Link ist abgelaufen oder wurde schon verwendet. Fordere einfach einen neuen an."
      >
        <Link href="/passwort-vergessen" className="knopf self-start">
          Neuen Link anfordern
        </Link>
      </AuthRahmen>
    );
  }
  return (
    <AuthRahmen
      titel="Neues Passwort"
      text="Danach bist du überall abgemeldet und meldest dich mit dem neuen Passwort und dem Code aus deiner Authenticator-App an."
    >
      <NeuesPasswort token={token} />
    </AuthRahmen>
  );
}
