import { redirect } from "next/navigation";
import { AuthBuehne } from "@/components/auth-rahmen";
import { Marke } from "@/components/marke";
import { api, passwortPerMail, registrierungAngeboten } from "@/server/lumiva";
import { AnmeldeFormular } from "./formular";

export default async function Anmelden() {
  const { benutzer } = await (await api()).praxis.ich();
  if (benutzer) redirect("/");
  const [passwortVergessen, registrierung] = await Promise.all([
    passwortPerMail(),
    registrierungAngeboten(),
  ]);
  return (
    <AuthBuehne>
      <header className="seite-ein flex flex-col gap-3">
        <h1>
          <Marke gross />
        </h1>
        <p className="font-titel text-muted text-xl">Klarheit für deine Praxis.</p>
      </header>
      <div className="seite-ein [animation-delay:60ms]">
        <AnmeldeFormular passwortVergessen={passwortVergessen} registrierung={registrierung} />
      </div>
    </AuthBuehne>
  );
}
