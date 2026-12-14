import symbol from "@/app/icon.svg";

/** Logo: das App-Symbol (src/app/icon.svg) und der Schriftzug „LUMIVA.“ mit goldenem Punkt. */
export function Marke({ gross = false }: { gross?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5 font-semibold tracking-tight">
      {/* Über den Import mit Hash in der Adresse: lange zwischengespeichert, nur einmal geladen. */}
      {/* biome-ignore lint/performance/noImgElement: kleines SVG, next/image bringt hier nichts. */}
      <img
        src={symbol.src}
        alt=""
        width={gross ? 44 : 30}
        height={gross ? 44 : 30}
        className={`shrink-0 ${gross ? "size-11 rounded-[0.8rem] shadow-leuchten" : "size-7.5 rounded-[0.55rem] shadow-karte"}`}
      />
      <span className={gross ? "text-3xl" : "text-lg"}>
        LUMIVA<span className="text-akzent">.</span>
      </span>
    </span>
  );
}
