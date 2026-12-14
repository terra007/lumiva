import { Zeichen } from "./zeichen";

/** Jeder Ort der Praxis bekommt eine eigene Farbe, unterscheidbar von den Statusfarben der Termine. */
const FARBEN = [
  "text-rose-600 dark:text-rose-400",
  "text-violet-600 dark:text-violet-400",
  "text-orange-600 dark:text-orange-400",
  "text-teal-600 dark:text-teal-400",
  "text-fuchsia-600 dark:text-fuchsia-400",
];

/** Kleines Ortssymbol in der Farbe des Orts, mit Namen oder nur als Symbol (Name im Tooltip). */
export function OrtAngabe({
  ort,
  orte,
  nurSymbol = false,
  className = "",
}: {
  ort: string | null | undefined;
  /** Alle Orte der Praxis, für die Farbe. */
  orte: string[];
  nurSymbol?: boolean;
  className?: string;
}) {
  if (!ort) return null;
  // Ein inzwischen entfernter Ort bekommt keine Farbe, sonst sähe er aus wie der erste.
  const i = orte.indexOf(ort);
  const farbe = i < 0 ? "text-muted" : FARBEN[i % FARBEN.length];
  return (
    <span className={`inline-flex min-w-0 items-center gap-0.5 ${className}`} title={ort}>
      <Zeichen name="ort" className={`size-3.5 shrink-0 ${farbe}`} />
      <span className={nurSymbol ? "sr-only" : "truncate"}>
        <span className="sr-only">Ort: </span>
        {ort}
      </span>
    </span>
  );
}
