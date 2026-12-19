import { Zeichen } from "./zeichen";

/** Jeder Ort der Praxis bekommt eine eigene Farbe, unterscheidbar von den Statusfarben der Termine. */
const FARBEN = [
  {
    text: "text-rose-600 dark:text-rose-400",
    rund: "bg-rose-100 text-rose-700 ring-rose-200 dark:bg-rose-950 dark:text-rose-300 dark:ring-rose-900",
  },
  {
    text: "text-violet-600 dark:text-violet-400",
    rund: "bg-violet-100 text-violet-700 ring-violet-200 dark:bg-violet-950 dark:text-violet-300 dark:ring-violet-900",
  },
  {
    text: "text-orange-600 dark:text-orange-400",
    rund: "bg-orange-100 text-orange-700 ring-orange-200 dark:bg-orange-950 dark:text-orange-300 dark:ring-orange-900",
  },
  {
    text: "text-teal-600 dark:text-teal-400",
    rund: "bg-teal-100 text-teal-700 ring-teal-200 dark:bg-teal-950 dark:text-teal-300 dark:ring-teal-900",
  },
  {
    text: "text-fuchsia-600 dark:text-fuchsia-400",
    rund: "bg-fuchsia-100 text-fuchsia-700 ring-fuchsia-200 dark:bg-fuchsia-950 dark:text-fuchsia-300 dark:ring-fuchsia-900",
  },
];
const OHNE_FARBE = { text: "text-muted", rund: "bg-line/60 text-muted ring-line" };

/** Größere Städte Österreichs (Landeshauptstädte und Statutarstädte); alle anderen Orte gelten als Dorf. */
const STADT =
  /\b(wien|graz|linz|salzburg|innsbruck|klagenfurt|villach|wels|st\.?\s*pölten|sankt\s+pölten|dornbirn|wiener\s+neustadt|steyr|feldkirch|bregenz|leoben|krems|eisenstadt|waidhofen|rust)\b/i;

/** Symbol je Ort: Stadt (z. B. Wien) oder Dorf (z. B. Eggendorf im Thale). */
export function ortSymbol(ort: string): "stadt" | "dorf" {
  return STADT.test(ort) ? "stadt" : "dorf";
}

/**
 * Kleines Ortssymbol (Stadt oder Dorf) in der Farbe des Orts: mit Namen, nur als Symbol (Name im
 * Tooltip) oder `rund` als kleiner Kreis.
 */
export function OrtAngabe({
  ort,
  orte,
  nurSymbol = false,
  rund = false,
  className = "",
}: {
  ort: string | null | undefined;
  /** Alle Orte der Praxis, für die Farbe. */
  orte: string[];
  nurSymbol?: boolean;
  rund?: boolean;
  className?: string;
}) {
  if (!ort) return null;
  // Ein inzwischen entfernter Ort bekommt keine Farbe, sonst sähe er aus wie der erste.
  const i = orte.indexOf(ort);
  const farben = i < 0 ? OHNE_FARBE : (FARBEN[i % FARBEN.length] ?? OHNE_FARBE);
  if (rund) {
    return (
      <span
        title={ort}
        className={`inline-flex size-6 shrink-0 items-center justify-center rounded-full font-semibold text-[0.7rem] ring-1 ${farben.rund} ${className}`}
      >
        <Zeichen name={ortSymbol(ort)} className="size-3.5" />
        <span className="sr-only">Ort: {ort}</span>
      </span>
    );
  }
  const farbe = farben.text;
  return (
    <span className={`inline-flex min-w-0 items-center gap-0.5 ${className}`} title={ort}>
      <Zeichen name={ortSymbol(ort)} className={`size-3.5 shrink-0 ${farbe}`} />
      <span className={nurSymbol ? "sr-only" : "truncate"}>
        <span className="sr-only">Ort: </span>
        {ort}
      </span>
    </span>
  );
}
