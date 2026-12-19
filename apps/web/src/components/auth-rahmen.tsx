import type { ReactNode } from "react";
import { Marke } from "./marke";

/** Der leuchtende goldene Punkt aus dem App-Symbol, mit warmem Schein. */
function Licht({ className }: { className: string }) {
  return (
    <span aria-hidden="true" className={`pointer-events-none absolute ${className}`}>
      <span className="absolute top-1/2 left-1/2 size-[28rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle,rgb(246_213_138/0.55)_0%,rgb(232_185_92/0.18)_32%,transparent_68%)]" />
      <span className="absolute top-1/2 left-1/2 size-16 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle_at_38%_34%,#fff6dc_0%,#f0c978_45%,#d39a33_100%)] shadow-[0_0_60px_10px_rgb(240_201_120/0.45)]" />
    </span>
  );
}

/** Nachtblauer Verlauf wie im App-Symbol. */
const NACHT = "bg-[linear-gradient(150deg,#2b3347_0%,#161a24_70%,#11141b_100%)] text-[#f4eee2]";

/**
 * Kopf der Anmeldung: am Handy eine nachtblaue Fläche mit Licht, oben randlos; auf breiten
 * Bildschirmen (dort ist die nachtblaue Fläche links) ein schlichter Kopf.
 */
export function HandyKopf({ children }: { children: ReactNode }) {
  return (
    <header
      className={`relative -mx-6 -mt-[calc(env(safe-area-inset-top)+3.5rem)] flex flex-col gap-8 overflow-hidden rounded-b-[2rem] px-6 pt-[calc(env(safe-area-inset-top)+2.5rem)] pb-20 ${NACHT} lg:m-0 lg:overflow-visible lg:rounded-none lg:bg-none lg:p-0 lg:text-foreground`}
    >
      <Licht className="top-8 right-12 scale-[0.55] lg:hidden" />
      {children}
    </header>
  );
}

/**
 * Bühne für Seiten ohne Anmeldung: auf breiten Bildschirmen links eine nachtblaue Fläche mit dem
 * leuchtenden Punkt aus dem App-Symbol, rechts der Inhalt. Am Handy nur der Inhalt (oder HandyKopf).
 */
export function AuthBuehne({
  children,
  breit = false,
  oben = false,
}: {
  children: ReactNode;
  breit?: boolean;
  /** Am Handy oben beginnen statt mittig (für HandyKopf, der bis an den oberen Rand reicht). */
  oben?: boolean;
}) {
  return (
    <div className="flex flex-1 lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <aside
        aria-hidden="true"
        className={`relative hidden overflow-hidden lg:flex lg:flex-col lg:justify-between lg:p-12 ${NACHT}`}
      >
        <Licht className="right-[18%] bottom-[22%]" />
        <div className="relative mt-auto flex max-w-sm flex-col gap-4">
          <p className="font-titel text-4xl leading-tight">Mehr Ruhe im Praxisalltag.</p>
          <p className="text-[#f4eee2]/70 leading-relaxed">
            Termine, Honorarnoten und Dokumentation für psychotherapeutische Praxen in Österreich.
            Gesundheitsdaten bleiben verschlüsselt.
          </p>
        </div>
      </aside>
      <main
        className={`mx-auto flex w-full flex-1 flex-col gap-6 ${oben ? "justify-start lg:justify-center" : "justify-center"} px-6 pt-[calc(env(safe-area-inset-top)+3.5rem)] pb-[calc(env(safe-area-inset-bottom)+3.5rem)] ${breit ? "max-w-xl" : "max-w-md"}`}
      >
        {children}
      </main>
    </div>
  );
}

/** Schlichter Rahmen für Seiten ohne Anmeldung: Logo, Titel, Text und Inhalt. */
export function AuthRahmen({
  titel,
  text,
  oberzeile,
  breit,
  children,
}: {
  titel: string;
  text?: ReactNode;
  /** Kleine Zeile über dem Titel, z. B. „Schritt 2 von 3“. */
  oberzeile?: string;
  breit?: boolean;
  children: ReactNode;
}) {
  return (
    <AuthBuehne breit={breit}>
      <header className="seite-ein flex flex-col gap-3">
        <div className="mb-4">
          <Marke />
        </div>
        {oberzeile && <p className="oberzeile text-akzent-text">{oberzeile}</p>}
        <h1 className="seiten-titel">{titel}</h1>
        {text && <p className="text-muted leading-relaxed">{text}</p>}
      </header>
      <div className="seite-ein flex flex-col gap-6 [animation-delay:60ms]">{children}</div>
    </AuthBuehne>
  );
}
