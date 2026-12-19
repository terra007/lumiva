import {
  formatDatumLang,
  monatsBeginn,
  nebeneinander,
  tageAddieren,
  wienDatum,
  wienZuDate,
  wochenBeginn,
  wochentag,
} from "@lumiva/domain";
import Link from "next/link";
import { AktionsKnopf, Auswahl, Feld, Formular } from "@/components/formular";
import { TerminHonorarnote } from "@/components/honorarnote-ausstellen";
import { KassierenKnopf } from "@/components/kassieren";
import { BezahltAbzeichen } from "@/components/noten-status";
import { OrtAngabe } from "@/components/ort-angabe";
import { Seitenkopf } from "@/components/seitenkopf";
import { Zeichen } from "@/components/zeichen";
import { datumIso, euro, formatDatum, TERMIN_STATUS, uhrzeit } from "@/lib/format";
import {
  terminAnlegen,
  terminLoeschen,
  terminOrt,
  terminStatus,
  terminVerschieben,
} from "@/server/aktionen";
import { praxisApi } from "@/server/lumiva";
import {
  ABWESEND_KLASSE,
  AbwesenheitenKarte,
  abwesenheitText,
  FEIERTAG_KLASSE,
} from "./abwesenheiten";

const START = 7;
const ENDE = 21;
const PX_PRO_STUNDE = 60;
const STUNDEN = Array.from({ length: ENDE - START }, (_, i) => START + i);
const HALBSTUNDEN = STUNDEN.flatMap((h) => {
  const hh = String(h).padStart(2, "0");
  return [`${hh}:00`, `${hh}:30`];
});
const TAGE = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
const TAGE_LANG = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
/** Im Monat zeigt ein Tag so viele Termine, der Rest steht als „+ n“ darunter. */
const MONAT_TERMINE = 3;

const monatJahr = new Intl.DateTimeFormat("de-AT", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const monatsName = (tag: string) => monatJahr.format(new Date(`${tag}T12:00:00Z`));

type Ansicht = "tag" | "woche" | "monat";
/** Je Ansicht: Beschriftung, gezeigte Tage [von, bis), Schritt für vor/zurück und Untertitel. */
const ANSICHTEN: Record<
  Ansicht,
  {
    text: string;
    zurueck: string;
    vor: string;
    zeitraum: (am: string) => [string, string];
    schritt: (am: string, richtung: 1 | -1) => string;
    untertitel: (am: string) => string;
  }
> = {
  tag: {
    text: "Tag",
    zurueck: "Voriger Tag",
    vor: "Nächster Tag",
    zeitraum: (am) => [am, tageAddieren(am, 1)],
    schritt: (am, r) => tageAddieren(am, r),
    untertitel: (am) => `${formatDatumLang(wienZuDate(am, "12:00"))} ${am.slice(0, 4)}`,
  },
  woche: {
    text: "Woche",
    zurueck: "Vorige Woche",
    vor: "Nächste Woche",
    zeitraum: (am) => [wochenBeginn(am), tageAddieren(wochenBeginn(am), 7)],
    schritt: (am, r) => tageAddieren(wochenBeginn(am), 7 * r),
    untertitel: (am) => {
      const w = wochenBeginn(am);
      return `${monatsName(tageAddieren(w, 3))} · ${formatDatum(w)} – ${formatDatum(tageAddieren(w, 6))}`;
    },
  },
  // Ganze Wochen rund um den Monat, damit das Raster mit Montag beginnt und mit Sonntag endet.
  monat: {
    text: "Monat",
    zurueck: "Voriger Monat",
    vor: "Nächster Monat",
    zeitraum: (am) => [
      wochenBeginn(monatsBeginn(am)),
      tageAddieren(wochenBeginn(tageAddieren(monatsBeginn(am, 1), -1)), 7),
    ],
    schritt: (am, r) => monatsBeginn(am, r),
    untertitel: (am) => monatsName(monatsBeginn(am)),
  },
};

const datumParam = (v: unknown) =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined;

export default async function Kalender({ searchParams }: PageProps<"/kalender">) {
  const q = await searchParams;
  const heute = wienDatum(new Date());
  const ansicht: Ansicht = q.ansicht === "tag" || q.ansicht === "monat" ? q.ansicht : "woche";
  // „am“ ist der gezeigte Tag; „woche“ bleibt für ältere Verweise gültig.
  const am = datumParam(q.am) ?? datumParam(q.woche) ?? heute;
  const monat = monatsBeginn(am);
  const [von, bis] = ANSICHTEN[ansicht].zeitraum(am);
  const tage: string[] = [];
  for (let t = von; t < bis; t = tageAddieren(t, 1)) tage.push(t);

  const lumiva = await praxisApi();
  const [termine, patienten, arten, orte, zahlung, frei, kommende, ich] = await Promise.all([
    lumiva.termine.zeitraum({ von: wienZuDate(von, "00:00"), bis: wienZuDate(bis, "00:00") }),
    lumiva.patienten.liste(),
    lumiva.praxis.sitzungsarten(),
    lumiva.praxis.orte(),
    lumiva.zahlungen.verfuegbar(),
    lumiva.abwesenheiten.zeitraum({ von, bis: tageAddieren(bis, -1) }),
    lumiva.abwesenheiten.zeitraum({ von: heute, bis: tageAddieren(heute, 365) }),
    lumiva.praxis.ich(),
  ]);
  // Honorarnoten enthalten die Diagnose: ausstellen und öffnen nur therapeutisch (§ 45 PThG 2024).
  const darfAusstellen = ich.praxis?.rolle !== "assistenz";
  const gewaehlt =
    typeof q.termin === "string" ? termine.find((t) => t.id === q.termin) : undefined;
  const vorPatient = typeof q.patient === "string" ? q.patient : undefined;
  // Klick auf eine freie Stelle im Raster belegt „Neuer Termin“ mit Tag und Uhrzeit vor.
  const vorDatum = datumParam(q.datum);
  const vorUhrzeit =
    typeof q.uhrzeit === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(q.uhrzeit)
      ? q.uhrzeit
      : undefined;
  const link = (tag: string, extra = "", a: Ansicht = ansicht) =>
    `/kalender?${a === "woche" ? "" : `ansicht=${a}&`}am=${tag}${extra}`;
  // Vorgeschlagener Tag für neue Einträge: heute, wenn sichtbar, sonst der erste gezeigte Tag.
  const standardTag = heute >= von && heute < bis ? heute : ansicht === "monat" ? monat : von;
  // Vorschläge für „Neuer Termin“; ändert sich einer, wird das Formular neu aufgebaut.
  const vorschlag = {
    patient: vorPatient,
    datum: vorDatum ?? standardTag,
    uhrzeit: vorUhrzeit ?? "09:00",
  };
  const patientParam = vorPatient ? `&patient=${encodeURIComponent(vorPatient)}` : "";
  const feiertag = (tag: string) => frei.feiertage.find((f) => f.datum === tag);
  const abwesend = (tag: string) => frei.abwesenheiten.filter((a) => a.von <= tag && a.bis >= tag);
  // Einmal nach Tag gruppieren statt je Tag alle Termine zu durchsuchen.
  const nachTag = new Map<string, typeof termine>();
  for (const t of termine) {
    const tag = datumIso(t.beginn);
    nachTag.set(tag, [...(nachTag.get(tag) ?? []), t]);
  }
  const amTag = (tag: string) => nachTag.get(tag) ?? [];
  /** Tooltip eines Termins: Zeit, Name, dann die übrigen Angaben. */
  const terminTitel = (t: (typeof termine)[number], ...mehr: (string | null)[]) =>
    [`${uhrzeit(t.beginn)}–${uhrzeit(t.ende)} ${t.patientName}`, ...mehr, t.ort]
      .filter(Boolean)
      .join(" · ");
  /** Hintergrund der Tagesspalte: Feiertag vor eigener Abwesenheit. */
  const tagKlasse = (tag: string) =>
    feiertag(tag)
      ? FEIERTAG_KLASSE
      : abwesend(tag).some((a) => a.eigene)
        ? ABWESEND_KLASSE
        : tag === heute
          ? "bg-akzent/[0.04]"
          : "";
  const terminKlasse = (t: (typeof termine)[number]) =>
    `${TERMIN_STATUS[t.status]?.klasse} ${gewaehlt?.id === t.id ? "ring-2 ring-akzent" : ""} ${t.status === "abgesagt" ? "line-through opacity-60" : ""}`;
  // Rote Linie für „jetzt“ in der heutigen Spalte, wenn die Uhrzeit im Raster liegt.
  const [jetztH, jetztM] = uhrzeit(new Date()).split(":").map(Number) as [number, number];
  const jetztTop =
    jetztH >= START && jetztH < ENDE ? (jetztH - START + jetztM / 60) * PX_PRO_STUNDE : null;
  const { zurueck, vor } = ANSICHTEN[ansicht];

  return (
    <div className="flex flex-col gap-6">
      <Seitenkopf
        titel="Kalender"
        untertitel={<span className="tabular-nums">{ANSICHTEN[ansicht].untertitel(am)}</span>}
      >
        <nav className="reiter" aria-label="Ansicht">
          {(Object.keys(ANSICHTEN) as Ansicht[]).map((a) => (
            <Link
              key={a}
              href={link(am, patientParam, a)}
              aria-current={a === ansicht ? "page" : undefined}
            >
              {ANSICHTEN[a].text}
            </Link>
          ))}
        </nav>
        <Link
          href={link(ANSICHTEN[ansicht].schritt(am, -1), patientParam)}
          className="knopf-symbol"
          aria-label={zurueck}
          title={zurueck}
        >
          <Zeichen name="links" />
        </Link>
        <Link href={link(heute, patientParam)} className="knopf-zweit">
          Heute
        </Link>
        <Link
          href={link(ANSICHTEN[ansicht].schritt(am, 1), patientParam)}
          className="knopf-symbol"
          aria-label={vor}
          title={vor}
        >
          <Zeichen name="rechts" />
        </Link>
        <a href="#neuer-termin" className="knopf xl:hidden">
          <Zeichen name="plus" />
          Neuer Termin
        </a>
      </Seitenkopf>

      {orte.length > 1 && (
        <p className="-mt-3 flex flex-wrap gap-x-4 gap-y-1 text-muted text-xs">
          {orte.map((o) => (
            <OrtAngabe key={o} ort={o} orte={orte} />
          ))}
        </p>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex min-w-0 flex-col gap-6">
          {/* Handy: Wochenliste statt Raster, das dort nur mit seitlichem Scrollen passt. */}
          {ansicht === "woche" && (
            <ol className="flex flex-col gap-3 md:hidden">
              {tage.map((tag, i) => (
                <li key={tag} className={`karte flex flex-col gap-2 p-4 ${tagKlasse(tag)}`}>
                  <div className="flex items-center gap-3">
                    <TagZahl
                      tag={tag}
                      heute={heute}
                      href={link(tag, patientParam, "tag")}
                      label={`${TAGE_LANG[i]} ${formatDatum(tag)} als Tag zeigen`}
                      className="size-9"
                      grund="bg-leiste"
                    />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="font-medium text-sm">
                        {TAGE_LANG[i]}
                        {tag === heute && <span className="font-normal text-muted"> · heute</span>}
                      </span>
                      <TagHinweise feiertag={feiertag(tag)?.name} abwesend={abwesend(tag)} />
                    </span>
                    <Link
                      href={link(am, `&datum=${tag}${patientParam}#neuer-termin`)}
                      className="knopf-symbol"
                      aria-label={`Neuer Termin am ${formatDatum(tag)}`}
                    >
                      <Zeichen name="plus" />
                    </Link>
                  </div>
                  {amTag(tag).length > 0 && (
                    <ul className="flex flex-col gap-1.5">
                      {amTag(tag).map((t) => (
                        <li key={t.id}>
                          <Link
                            href={link(am, `&termin=${t.id}#termin`)}
                            className={`flex items-center gap-3 rounded-lg border-current/20 border-l-[3px] px-3 py-2 text-sm ${terminKlasse(t)}`}
                          >
                            <span className="font-semibold tabular-nums">
                              {uhrzeit(t.beginn)}–{uhrzeit(t.ende)}
                            </span>
                            <span className="min-w-0 flex-1 truncate">{t.patientName}</span>
                            <OrtAngabe ort={t.ort} orte={orte} nurSymbol />
                            <Zeichen name="rechts" className="size-4 opacity-60" />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ol>
          )}

          {ansicht === "monat" && (
            <div className="karte overflow-hidden p-0">
              <div className="grid grid-cols-7 border-line border-b">
                {TAGE.map((t) => (
                  <span
                    key={t}
                    className="py-2 text-center text-muted text-xs uppercase tracking-wide"
                  >
                    {t}
                  </span>
                ))}
              </div>
              <ol className="grid grid-cols-7">
                {tage.map((tag) => {
                  const liste = amTag(tag);
                  const fremd = tag.slice(0, 7) !== monat.slice(0, 7);
                  return (
                    <li
                      key={tag}
                      className={`flex min-h-16 min-w-0 flex-col gap-1 border-line border-b p-1 md:min-h-28 md:p-1.5 [&:not(:nth-child(7n+1))]:border-l ${tagKlasse(tag)} ${fremd ? "opacity-45" : ""}`}
                    >
                      <TagZahl
                        tag={tag}
                        heute={heute}
                        href={link(tag, patientParam, "tag")}
                        label={`${formatDatum(tag)} als Tag zeigen, ${liste.length} Termine`}
                        className="size-7 self-center text-sm md:self-start"
                      />
                      <div className="hidden md:block">
                        <TagHinweise feiertag={feiertag(tag)?.name} abwesend={abwesend(tag)} />
                      </div>
                      {/* Handy: Punkte je Termin; größer: kurze Einträge. */}
                      {liste.length > 0 && (
                        <span className="flex flex-wrap justify-center gap-0.5 md:hidden">
                          {liste.slice(0, 6).map((t) => (
                            <span
                              key={t.id}
                              className={`size-1.5 rounded-full ${t.status === "abgesagt" ? "bg-muted/50" : "bg-akzent"}`}
                            />
                          ))}
                        </span>
                      )}
                      <ul className="hidden flex-col gap-0.5 md:flex">
                        {liste.slice(0, MONAT_TERMINE).map((t) => (
                          <li key={t.id}>
                            <Link
                              href={link(am, `&termin=${t.id}#termin`)}
                              title={terminTitel(t)}
                              className={`flex items-center gap-1 rounded px-1 py-0.5 text-[11px] leading-tight ${terminKlasse(t)}`}
                            >
                              <span className="font-semibold tabular-nums">
                                {uhrzeit(t.beginn)}
                              </span>
                              <span className="min-w-0 flex-1 truncate">{t.patientName}</span>
                              <OrtAngabe ort={t.ort} orte={orte} nurSymbol />
                            </Link>
                          </li>
                        ))}
                        {liste.length > MONAT_TERMINE && (
                          <li>
                            <Link
                              href={link(tag, patientParam, "tag")}
                              className="px-1 text-muted text-xs hover:text-foreground"
                            >
                              + {liste.length - MONAT_TERMINE} weitere
                            </Link>
                          </li>
                        )}
                      </ul>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}

          {ansicht !== "monat" && (
            <div
              className={`karte self-stretch overflow-x-auto p-0 ${ansicht === "woche" ? "hidden md:block" : ""}`}
            >
              <div
                className={`grid ${tage.length > 1 ? "min-w-[640px]" : ""}`}
                style={{ gridTemplateColumns: `52px repeat(${tage.length}, minmax(0, 1fr))` }}
              >
                <div className="sticky top-0 border-line border-b" />
                {tage.map((t) => (
                  <div
                    key={t}
                    className={`flex min-w-0 flex-col items-center gap-0.5 border-line border-b border-l px-1 py-2 text-center text-sm ${tagKlasse(t)}`}
                  >
                    <span className="text-muted text-xs uppercase tracking-wide">
                      {(ansicht === "tag" ? TAGE_LANG : TAGE)[wochentag(t)]}
                    </span>
                    <TagZahl
                      tag={t}
                      heute={heute}
                      href={link(t, patientParam, "tag")}
                      label={`${formatDatum(t)} als Tag zeigen`}
                      className="size-8"
                    />
                    <TagHinweise feiertag={feiertag(t)?.name} abwesend={abwesend(t)} />
                  </div>
                ))}
                <div className="relative" style={{ height: (ENDE - START) * PX_PRO_STUNDE }}>
                  {STUNDEN.slice(1).map((stunde) => (
                    <span
                      key={stunde}
                      className="absolute right-2 text-[11px] text-muted tabular-nums"
                      style={{ top: (stunde - START) * PX_PRO_STUNDE - 7 }}
                    >
                      {String(stunde).padStart(2, "0")}:00
                    </span>
                  ))}
                </div>
                {tage.map((tag) => (
                  <div
                    key={tag}
                    className={`relative border-line border-l ${tagKlasse(tag)}`}
                    style={{ height: (ENDE - START) * PX_PRO_STUNDE }}
                  >
                    {STUNDEN.map((stunde) => (
                      <div
                        key={stunde}
                        className="absolute inset-x-0 border-line/70 border-t"
                        style={{ top: (stunde - START) * PX_PRO_STUNDE }}
                      />
                    ))}
                    {tag === heute && jetztTop !== null && (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-0 z-20 h-0.5 bg-red-500"
                        style={{ top: jetztTop }}
                      >
                        <span className="-left-1 -top-[3px] absolute size-2 rounded-full bg-red-500" />
                      </div>
                    )}
                    {/* Freie Halbstunden: Klick schlägt dort einen neuen Termin vor. Termine liegen darüber. */}
                    {HALBSTUNDEN.map((zeit, i) => {
                      const aktiv = vorDatum === tag && vorUhrzeit === zeit;
                      return (
                        <Link
                          key={zeit}
                          href={link(
                            am,
                            `&datum=${tag}&uhrzeit=${zeit}${patientParam}#neuer-termin`,
                          )}
                          prefetch={false}
                          tabIndex={-1}
                          aria-label={`Neuer Termin am ${formatDatum(tag)} um ${zeit}`}
                          className={`absolute inset-x-0 hover:bg-akzent/10 ${aktiv ? "bg-akzent/15 ring-1 ring-akzent ring-inset" : ""}`}
                          style={{ top: (i * PX_PRO_STUNDE) / 2, height: PX_PRO_STUNDE / 2 }}
                        />
                      );
                    })}
                    {nebeneinander(amTag(tag)).map((t) => {
                      const [h, m] = uhrzeit(t.beginn).split(":").map(Number) as [number, number];
                      const dauer = (t.ende.getTime() - t.beginn.getTime()) / 60_000;
                      const top = Math.max(0, (h - START + m / 60) * PX_PRO_STUNDE);
                      const hoehe = Math.max(22, (dauer / 60) * PX_PRO_STUNDE - 2);
                      return (
                        <Link
                          key={t.id}
                          href={link(am, `&termin=${t.id}#termin`)}
                          title={terminTitel(t, t.sitzungsart)}
                          className={`absolute z-10 flex flex-wrap content-start items-center gap-x-1 overflow-hidden rounded-lg border-current/20 border-l-[3px] px-1.5 py-1 text-xs leading-tight shadow-sm transition hover:z-20 hover:shadow-md ${terminKlasse(t)}`}
                          // Sich überschneidende Termine teilen sich die Breite der Spalte.
                          style={{
                            top,
                            height: hoehe,
                            left: `calc(${(t.spalte / t.spalten) * 100}% + 4px)`,
                            width: `calc(${100 / t.spalten}% - 8px)`,
                          }}
                        >
                          {/* Zeit und Ort in der ersten Zeile, der Ort nimmt nur den Rest; der Name darunter. */}
                          <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums">
                            {uhrzeit(t.beginn)}
                            {ansicht === "tag" && `–${uhrzeit(t.ende)}`}
                          </span>{" "}
                          <span
                            className={`order-last min-w-0 basis-full ${hoehe < 56 ? "truncate" : "line-clamp-2"}`}
                          >
                            {t.patientName}
                            {ansicht === "tag" && (
                              <span className="font-normal opacity-75"> · {t.sitzungsart}</span>
                            )}
                          </span>
                          <OrtAngabe
                            ort={t.ort}
                            orte={orte}
                            nurSymbol={ansicht !== "tag" || t.spalten > 1}
                            className="min-w-0 grow basis-0 justify-end"
                          />
                        </Link>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <aside className="flex flex-col gap-6">
          {gewaehlt && (
            <section
              id="termin"
              className="karte flex scroll-mt-20 flex-col gap-3 ring-1 ring-akzent/40"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <Link href={`/patienten/${gewaehlt.patientId}`} className="verweis font-semibold">
                    {gewaehlt.patientName}
                  </Link>
                  <p className="text-muted text-sm">
                    {formatDatum(datumIso(gewaehlt.beginn))}, {uhrzeit(gewaehlt.beginn)}–
                    {uhrzeit(gewaehlt.ende)} · {gewaehlt.sitzungsart} · {euro(gewaehlt.honorarCent)}
                  </p>
                  <OrtAngabe ort={gewaehlt.ort} orte={orte} className="text-sm" />
                </div>
                <Link
                  href={link(am, patientParam)}
                  className="knopf-symbol size-8 border-transparent"
                  aria-label="Schließen"
                >
                  <Zeichen name="schliessen" />
                </Link>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`abzeichen ${TERMIN_STATUS[gewaehlt.status]?.klasse}`}>
                  {TERMIN_STATUS[gewaehlt.status]?.text}
                </span>
                {gewaehlt.bezahltAm && <BezahltAbzeichen am={formatDatum(gewaehlt.bezahltAm)} />}
              </div>
              {zahlung.kasse && gewaehlt.kassieren && (
                <KassierenKnopf
                  terminId={gewaehlt.id}
                  geparkt={gewaehlt.geparkt}
                  {...gewaehlt.kassieren}
                />
              )}
              <TerminHonorarnote
                termin={gewaehlt}
                darfAusstellen={darfAusstellen}
                kasse={zahlung.kasse}
              />
              {/* Bezahlte Sitzungen bleiben, wie sie sind; sonst stimmt die Zahlung nicht mehr. */}
              {!gewaehlt.bezahltAm && (
                <div className="flex flex-col gap-2 border-line border-t pt-3">
                  <h3 className="font-medium text-muted text-xs uppercase tracking-wide">Status</h3>
                  <div className="flex flex-wrap gap-2">
                    {(["erledigt", "abgesagt", "geplant"] as const)
                      .filter((s) => s !== gewaehlt.status)
                      .map((s) => (
                        <AktionsKnopf
                          key={s}
                          aktion={terminStatus}
                          felder={{ id: gewaehlt.id, status: s }}
                          text={TERMIN_STATUS[s]?.text ?? s}
                          klasse={s === "erledigt" ? "knopf" : "knopf-zweit"}
                        />
                      ))}
                  </div>
                  {gewaehlt.status !== "nicht_erschienen" && (
                    <Formular
                      aktion={terminStatus}
                      knopf="Nicht erschienen"
                      knopfKlasse="knopf-zweit w-full"
                      className="grid grid-cols-[1fr_auto] items-end gap-2 [&>p]:col-span-2"
                    >
                      <input type="hidden" name="id" value={gewaehlt.id} />
                      <input type="hidden" name="status" value="nicht_erschienen" />
                      <label className="etikett font-normal text-muted text-xs">
                        Ausfallhonorar €
                        <input
                          name="ausfallhonorar"
                          inputMode="decimal"
                          className="eingabe"
                          placeholder="optional"
                        />
                      </label>
                    </Formular>
                  )}
                </div>
              )}
              {orte.length > 0 && (
                <div className="flex flex-col gap-2 border-line border-t pt-3">
                  <h3 className="font-medium text-muted text-xs uppercase tracking-wide">Ort</h3>
                  <Formular
                    key={`${gewaehlt.id}|${gewaehlt.ort}`}
                    aktion={terminOrt}
                    knopf="Ort speichern"
                    knopfKlasse="knopf-zweit w-full"
                    className="grid grid-cols-[1fr_auto] items-center gap-2 [&>p]:col-span-2"
                  >
                    <input type="hidden" name="id" value={gewaehlt.id} />
                    <OrtWahl orte={orte} wert={gewaehlt.ort} />
                  </Formular>
                </div>
              )}
              {gewaehlt.status === "geplant" && (
                <>
                  <div className="flex flex-col gap-2 border-line border-t pt-3">
                    <h3 className="font-medium text-muted text-xs uppercase tracking-wide">
                      Verschieben
                    </h3>
                    <Formular
                      aktion={terminVerschieben}
                      knopf="Verschieben"
                      knopfKlasse="knopf-zweit w-full"
                      trotzKnopf="Trotzdem verschieben"
                      className="grid grid-cols-2 gap-2 [&>div]:col-span-2 [&>p]:col-span-2"
                    >
                      <input type="hidden" name="id" value={gewaehlt.id} />
                      <input
                        name="datum"
                        type="date"
                        aria-label="Neues Datum"
                        defaultValue={datumIso(gewaehlt.beginn)}
                        className="eingabe"
                        required
                      />
                      <input
                        name="uhrzeit"
                        type="time"
                        aria-label="Neue Uhrzeit"
                        defaultValue={uhrzeit(gewaehlt.beginn)}
                        step={300}
                        className="eingabe"
                        required
                      />
                    </Formular>
                  </div>
                  <div className="flex flex-wrap gap-2 border-line border-t pt-3">
                    <AktionsKnopf
                      aktion={terminLoeschen}
                      felder={{ id: gewaehlt.id, zurueck: link(am, patientParam) }}
                      text="Löschen"
                      klasse="knopf-gefahr"
                      bestaetigen="Diesen Termin löschen?"
                    />
                    {gewaehlt.serieId && (
                      <AktionsKnopf
                        aktion={terminLoeschen}
                        felder={{ id: gewaehlt.id, serie: "ja", zurueck: link(am, patientParam) }}
                        text="Serie ab hier löschen"
                        klasse="knopf-gefahr"
                        bestaetigen="Diesen und alle folgenden geplanten Termine der Serie löschen?"
                      />
                    )}
                  </div>
                </>
              )}
            </section>
          )}

          <section id="neuer-termin" className="karte flex scroll-mt-20 flex-col gap-3">
            <h2 className="karten-titel">Neuer Termin</h2>
            {patienten.length === 0 ? (
              <p className="text-muted text-sm">
                Lege zuerst einen{" "}
                <Link href="/patienten/neu" className="verweis">
                  Patienten
                </Link>{" "}
                an.
              </p>
            ) : (
              <Formular
                // Neuer Schlüssel bei anderem Vorschlag, sonst behalten die Felder den alten Wert.
                key={Object.values(vorschlag).join("|")}
                aktion={terminAnlegen}
                knopf="Termin anlegen"
                trotzKnopf="Trotzdem anlegen"
                erfolg="Termin angelegt"
                className="flex flex-col gap-3"
              >
                <Auswahl
                  name="patientId"
                  label="Patient"
                  pflicht
                  wert={vorschlag.patient}
                  optionen={patienten.map((p) => ({
                    wert: p.id,
                    text: `${p.nachname}, ${p.vorname}`,
                  }))}
                />
                <Auswahl
                  name="sitzungsartId"
                  label="Sitzungsart"
                  pflicht
                  wert={arten.find((a) => a.name === "Einzelsitzung")?.id}
                  optionen={arten
                    .filter((a) => a.aktiv)
                    .map((a) => ({
                      wert: a.id,
                      text: `${a.name} (${a.dauerMinuten} Min., ${euro(a.honorarCent)})`,
                    }))}
                />
                <div className="grid grid-cols-2 gap-3">
                  <Feld name="datum" label="Datum" typ="date" pflicht wert={vorschlag.datum} />
                  <Feld
                    name="uhrzeit"
                    label="Uhrzeit"
                    typ="time"
                    pflicht
                    wert={vorschlag.uhrzeit}
                    step={300}
                  />
                </div>
                {orte.length > 0 && (
                  <Auswahl name="ort" label="Ort" pflicht wert="" optionen={ortOptionen(orte)} />
                )}
                <Auswahl
                  name="anzahl"
                  label="Wiederholen"
                  wert="1"
                  optionen={[
                    { wert: "1", text: "Einmalig" },
                    ...[4, 8, 10, 12, 20].map((n) => ({
                      wert: String(n),
                      text: `Wöchentlich, ${n} Termine`,
                    })),
                  ]}
                />
              </Formular>
            )}
          </section>

          <AbwesenheitenKarte kommende={kommende.abwesenheiten} vorschlag={standardTag} />
        </aside>
      </div>
    </div>
  );
}

/**
 * Orte zur Auswahl. Der Ort ist Pflicht: Die leere erste Zeile „Bitte wählen“ lässt sich nicht
 * speichern (required). Ein inzwischen entfernter Ort bleibt wählbar, damit Speichern ihn
 * nicht still löscht.
 */
function ortOptionen(orte: string[], aktuell?: string | null) {
  const liste = aktuell && !orte.includes(aktuell) ? [...orte, aktuell] : orte;
  const optionen = liste.map((o) => ({ wert: o, text: o }));
  return aktuell ? optionen : [{ wert: "", text: "Bitte wählen …" }, ...optionen];
}

function OrtWahl({ orte, wert }: { orte: string[]; wert?: string | null }) {
  return (
    <select name="ort" defaultValue={wert ?? ""} required aria-label="Ort" className="eingabe">
      {ortOptionen(orte, wert).map((o) => (
        <option key={o.wert} value={o.wert}>
          {o.text}
        </option>
      ))}
    </select>
  );
}

/** Tageszahl als Verweis auf die Tagesansicht; heute hervorgehoben. */
function TagZahl({
  tag,
  heute,
  href,
  label,
  className,
  grund = "",
}: {
  tag: string;
  heute: string;
  href: string;
  label: string;
  className: string;
  /** Hintergrund an anderen Tagen als heute. */
  grund?: string;
}) {
  return (
    <Link
      href={href}
      aria-label={label}
      aria-current={tag === heute ? "date" : undefined}
      className={`flex shrink-0 items-center justify-center rounded-full font-semibold tabular-nums ${className} ${tag === heute ? "bg-akzent text-nacht ring-4 ring-akzent/20" : `${grund} hover:bg-akzent/15`}`}
    >
      {Number(tag.slice(8, 10))}
    </Link>
  );
}

/** Feiertag und Abwesenheiten unter dem Tag. */
function TagHinweise({
  feiertag,
  abwesend,
}: {
  feiertag?: string;
  abwesend: (Parameters<typeof abwesenheitText>[0] & { id: string })[];
}) {
  return (
    <>
      {feiertag && (
        <span className="block max-w-full truncate font-medium text-rose-700 text-xs dark:text-rose-300">
          {feiertag}
        </span>
      )}
      {abwesend.map((a) => (
        <span
          key={a.id}
          className="block max-w-full truncate font-normal text-amber-800 text-xs dark:text-amber-300"
        >
          {abwesenheitText(a)}
        </span>
      ))}
    </>
  );
}
