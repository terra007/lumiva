import Link from "next/link";
import { Zeichen, type ZeichenName } from "./zeichen";

/** Kachel mit einer Zahl. Mit `href` als Verweis, sonst als reine Anzeige. */
export function Kennzahl({
  titel,
  wert,
  unten,
  href,
  zeichen,
}: {
  titel: string;
  wert: string;
  unten?: string;
  href?: string;
  /** Kleines Symbol oben rechts. */
  zeichen?: ZeichenName;
}) {
  const inhalt = (
    <>
      <span className="flex items-start justify-between gap-2">
        <span className="text-muted text-xs leading-snug md:text-sm">{titel}</span>
        {zeichen && (
          <span className="lichtkreis -mt-0.5 -mr-0.5 hidden size-8 sm:flex">
            <Zeichen name={zeichen} className="size-4" />
          </span>
        )}
      </span>
      <span className="font-semibold text-xl tabular-nums tracking-tight md:text-3xl">{wert}</span>
      {unten && <span className="text-muted text-xs leading-snug">{unten}</span>}
    </>
  );
  const klasse = "karte flex min-w-0 flex-col gap-1.5 p-3.5 md:p-5";
  if (!href) return <div className={klasse}>{inhalt}</div>;
  return (
    <Link href={href} className={`${klasse} karte-verweis`}>
      {inhalt}
    </Link>
  );
}
