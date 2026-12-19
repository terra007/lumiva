import { vorname } from "@lumiva/domain";
import Link from "next/link";
import { TerminBezahlen } from "@/components/kassieren";
import { Kennzahl } from "@/components/kennzahl";
import { OrtAngabe } from "@/components/ort-angabe";
import { Zeichen } from "@/components/zeichen";
import { ZuschussAntrag } from "@/components/zuschuss-antrag";
import { euro, formatDatum, formatDatumLang, TERMIN_STATUS, uhrzeit } from "@/lib/format";
import { praxisApi } from "@/server/lumiva";

/** Begrüßung nach Wiener Tageszeit. */
function gruss(jetzt: Date): string {
  const stunde = Number(
    new Intl.DateTimeFormat("de-AT", {
      hour: "numeric",
      hourCycle: "h23",
      timeZone: "Europe/Vienna",
    }).format(jetzt),
  );
  if (stunde < 11) return "Guten Morgen";
  if (stunde < 18) return "Guten Tag";
  return "Guten Abend";
}

export default async function Uebersicht() {
  const lumiva = await praxisApi();
  const [heute, patienten, ich, orte, { kasse }] = await Promise.all([
    lumiva.uebersicht.heute(),
    lumiva.patienten.liste(),
    lumiva.praxis.ich(),
    lumiva.praxis.orte(),
    lumiva.zahlungen.verfuegbar(),
  ]);
  const jetzt = new Date();
  // Antrag als PDF enthält die Diagnose: nur für Therapeuten (§ 45 PThG 2024).
  const antraege =
    ich.praxis?.rolle === "assistenz" ? [] : patienten.filter((p) => p.zuschussAntragFaellig);
  const leer = heute.aktivePatienten === 0;
  const naechster = heute.termine.find((t) => t.status === "geplant" && t.ende > jetzt);
  const offeneNoten = heute.offeneHonorarnoten.anzahl;

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-2">
        <p className="oberzeile">{formatDatumLang(jetzt)}</p>
        <h1 className="seiten-titel">
          {gruss(jetzt)}, {vorname(ich.benutzer?.name ?? "")}
        </h1>
      </header>

      {leer && ich.praxis?.rolle !== "assistenz" && (
        <section className="karte flex flex-col items-start gap-3 border-akzent/40 bg-[radial-gradient(ellipse_80%_120%_at_100%_0%,color-mix(in_oklab,var(--akzent)_16%,transparent),transparent_70%)]">
          <h2 className="karten-titel">Noch leer hier</h2>
          <p className="text-muted text-sm">
            Lege deinen ersten Patienten an. Termine, Dokumentation und Honorarnoten hängen an ihm.
          </p>
          <div className="flex flex-wrap gap-2">
            <Link href="/patienten/neu" className="knopf">
              <Zeichen name="plus" />
              Patient anlegen
            </Link>
          </div>
        </section>
      )}

      <section className="grid grid-cols-3 gap-3 md:gap-4">
        <Kennzahl
          titel="Termine heute"
          wert={String(heute.termine.length)}
          unten={naechster ? `Nächster um ${uhrzeit(naechster.beginn)}` : undefined}
          href="/kalender"
          zeichen="kalender"
        />
        <Kennzahl
          titel="Offene Honorarnoten"
          wert={euro(heute.offeneHonorarnoten.summeCent)}
          unten={
            offeneNoten === 0
              ? "alles bezahlt"
              : `${offeneNoten} ${offeneNoten === 1 ? "Note" : "Noten"} unbezahlt`
          }
          href="/honorarnoten"
          zeichen="honorarnoten"
        />
        <Kennzahl
          titel="Offene Aufgaben"
          wert={String(heute.offeneAufgaben)}
          href="/aufgaben"
          zeichen="aufgaben"
        />
      </section>

      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <div className="flex flex-col gap-6">
          <section className="karte flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <h2 className="karten-titel">Heute</h2>
              <Link
                href="/kalender"
                className="inline-flex items-center gap-1 rounded-lg text-muted text-sm transition hover:text-akzent-text"
              >
                Zum Kalender
                <Zeichen name="rechts" className="size-4" />
              </Link>
            </div>
            {heute.termine.length === 0 ? (
              <div className="leer">
                <Zeichen name="kalender" className="size-6" />
                Heute stehen keine Termine an.
              </div>
            ) : (
              <ul className="-mx-2 flex flex-col">
                {heute.termine.map((t) => {
                  const laeuft = t.beginn <= jetzt && t.ende > jetzt && t.status === "geplant";
                  return (
                    <li
                      key={t.id}
                      className={`grid grid-cols-[5.75rem_minmax(0,1fr)] items-center gap-x-3 gap-y-2 rounded-xl px-2 py-3 transition sm:flex sm:flex-wrap sm:gap-x-4 ${laeuft ? "bg-akzent/10 ring-1 ring-akzent/30" : "hover:bg-leiste/70"}`}
                    >
                      <span className="flex shrink-0 flex-col font-medium text-sm tabular-nums sm:w-28">
                        <span className="whitespace-nowrap">
                          {uhrzeit(t.beginn)} – {uhrzeit(t.ende)}
                        </span>
                        {laeuft && <span className="text-akzent-text text-xs">läuft gerade</span>}
                      </span>
                      <span className="flex min-w-0 flex-1 items-center gap-2.5 sm:min-w-36">
                        <OrtAngabe ort={t.ort} orte={orte} rund />
                        <span className="flex min-w-0 flex-col">
                          <Link href={`/patienten/${t.patientId}`} className="verweis truncate">
                            {t.patientName}
                          </Link>
                          <span className="truncate text-muted text-xs">{t.sitzungsart}</span>
                        </span>
                      </span>
                      <span className="col-start-2 flex items-center gap-2">
                        <span className={`abzeichen ${TERMIN_STATUS[t.status]?.klasse}`}>
                          {TERMIN_STATUS[t.status]?.text}
                        </span>
                        {t.bezahltAm && (
                          <span className="abzeichen bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
                            Bezahlt
                          </span>
                        )}
                        <TerminBezahlen
                          terminId={t.id}
                          status={t.status}
                          honorarCent={t.honorarCent}
                          kassierenCent={
                            t.kassieren?.abschliessen ? null : (t.kassieren?.betragCent ?? null)
                          }
                          geparkt={t.geparkt}
                          kasse={kasse}
                        />
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="karte flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <h2 className="karten-titel">Morgen</h2>
              <Link
                href={`/kalender?ansicht=tag&am=${heute.morgen.datum}`}
                className="inline-flex items-center gap-1 rounded-lg text-muted text-sm transition hover:text-akzent-text"
              >
                {formatDatum(heute.morgen.datum)}
                <Zeichen name="rechts" className="size-4" />
              </Link>
            </div>
            {heute.morgen.termine.length === 0 ? (
              <div className="leer">
                <Zeichen name="kalender" className="size-6" />
                Morgen stehen keine Termine an.
              </div>
            ) : (
              <ul className="-mx-2 flex flex-col">
                {heute.morgen.termine.map((t) => (
                  <li
                    key={t.id}
                    className="grid grid-cols-[5.75rem_minmax(0,1fr)] items-center gap-x-3 rounded-xl px-2 py-3 transition hover:bg-leiste/70 sm:flex sm:gap-x-4"
                  >
                    <span className="whitespace-nowrap font-medium text-sm tabular-nums sm:w-28">
                      {uhrzeit(t.beginn)} – {uhrzeit(t.ende)}
                    </span>
                    <span className="flex min-w-0 flex-1 items-center gap-2.5">
                      <OrtAngabe ort={t.ort} orte={orte} rund />
                      <span className="flex min-w-0 flex-col">
                        <Link href={`/patienten/${t.patientId}`} className="verweis truncate">
                          {t.patientName}
                        </Link>
                        <span className="truncate text-muted text-xs">{t.sitzungsart}</span>
                      </span>
                    </span>
                    {t.status !== "geplant" && (
                      <span className={`abzeichen col-start-2 ${TERMIN_STATUS[t.status]?.klasse}`}>
                        {TERMIN_STATUS[t.status]?.text}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {antraege.length > 0 && (
          <section className="karte flex flex-col gap-4">
            <h2 className="karten-titel">Zuschussanträge</h2>
            {antraege.map((p) => (
              <ZuschussAntrag
                key={p.id}
                patientId={p.id}
                sitzungen={p.sitzungen}
                name={`${p.vorname} ${p.nachname}`}
              />
            ))}
          </section>
        )}
      </div>
    </div>
  );
}
