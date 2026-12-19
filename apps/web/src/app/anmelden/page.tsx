import { redirect } from "next/navigation";
import { AuthBuehne, HandyKopf } from "@/components/auth-rahmen";
import { Marke } from "@/components/marke";
import { Zeichen } from "@/components/zeichen";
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
    <AuthBuehne oben>
      {/* Am Handy auf Nachtblau; breit ist die nachtblaue Fläche links. */}
      <HandyKopf>
        <h1 className="seite-ein relative">
          <Marke gross />
        </h1>
        <div className="seite-ein relative flex flex-col gap-1 [animation-delay:40ms]">
          <h2 className="font-titel text-[2rem] leading-tight tracking-tight">
            Willkommen zurück.
          </h2>
          <p className="opacity-65 lg:text-muted lg:opacity-100">Klarheit für deine Praxis.</p>
        </div>
      </HandyKopf>
      <div className="seite-ein relative -mt-20 lg:mt-0 [animation-delay:80ms]">
        <AnmeldeFormular passwortVergessen={passwortVergessen} registrierung={registrierung} />
      </div>
      <p className="seite-ein flex items-center justify-center gap-1.5 text-muted text-xs lg:hidden [animation-delay:120ms]">
        <Zeichen name="schloss" className="size-3.5" />
        Gesundheitsdaten bleiben verschlüsselt.
      </p>
    </AuthBuehne>
  );
}
