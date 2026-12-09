import type { ReactNode } from "react";

/** Schlichter Rahmen für Seiten ohne Anmeldung: Logo, Titel, Text und Inhalt. */
export function AuthRahmen({
  titel,
  text,
  children,
}: {
  titel: string;
  text?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 px-6 py-16">
      <header className="flex flex-col gap-2">
        <p className="font-semibold text-xl tracking-tight">
          LUMIVA<span className="text-akzent">.</span>
        </p>
        <h1 className="font-semibold text-2xl tracking-tight md:text-3xl">{titel}</h1>
        {text && <p className="text-muted">{text}</p>}
      </header>
      {children}
    </main>
  );
}
