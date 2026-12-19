import { wienDatum } from "@lumiva/domain";
import Link from "next/link";
import { AktionsKnopf, Formular } from "@/components/formular";
import { Kassieren } from "@/components/kassieren";
import { BezahltAbzeichen, NotenStatus } from "@/components/noten-status";
import { RechnungsortWahl } from "@/components/rechnungsort-wahl";
import { Seitenkopf } from "@/components/seitenkopf";
import { Zeichen } from "@/components/zeichen";
import { datumIso, euro, formatDatum } from "@/lib/format";
import {
  honorarnoteAusstellen,
  honorarnoteBezahlt,
  honorarnoteStornieren,
} from "@/server/aktionen";
import { praxisApi } from "@/server/lumiva";

const FILTER = {
  alle: "Alle",
  offen: "Offen",
  bezahlt: "Bezahlt",
  storniert: "Storniert",
} as const;
type Filter = keyof typeof FILTER;

type Note = { bezahltAm: string | null; storniertAm: string | null };
const PASST: Record<Filter, (n: Note) => boolean> = {
  alle: () => true,
  offen: (n) => !n.bezahltAm && !n.storniertAm,
  bezahlt: (n) => !!n.bezahltAm && !n.storniertAm,
  storniert: (n) => !!n.storniertAm,
};

export default async function Honorarnoten({ searchParams }: PageProps<"/honorarnoten">) {
  const { status } = await searchParams;
  const filter: Filter =
    typeof status === "string" && status in FILTER ? (status as Filter) : "alle";
  const api = await praxisApi();
  const [noten, abrechenbar, ich, zahlung, praxis] = await Promise.all([
    api.honorarnoten.liste(),
    api.honorarnoten.abrechenbar(),
    api.praxis.ich(),
    api.zahlungen.verfuegbar(),
    api.praxis.einstellungen(),
  ]);
  // Die PDF enthält die Diagnose; die Assistenz sieht keine Akteninhalte (§ 45 PThG 2024).
  const therapeutisch = ich.praxis?.rolle !== "assistenz";
  const heute = wienDatum(new Date());
  const offen = noten.filter(PASST.offen);
  const sichtbar = noten.filter(PASST[filter]);
  const sitzungenOffen = abrechenbar.reduce((s, p) => s + p.sitzungen.length, 0);
  return (
    <div className="flex flex-col gap-6">
      <Seitenkopf
        titel="Honorarnoten"
        untertitel={
          <>
            {sitzungenOffen} {sitzungenOffen === 1 ? "Sitzung" : "Sitzungen"} noch abzurechnen,{" "}
            {euro(abrechenbar.reduce((s, p) => s + p.summeCent, 0))}. {offen.length}{" "}
            {offen.length === 1 ? "Honorarnote" : "Honorarnoten"} offen,{" "}
            {euro(offen.reduce((s, n) => s + n.summeCent, 0))}.
          </>
        }
      />

      <section className="flex flex-col gap-3">
        <h2 className="abschnitt-titel">Noch abzurechnen</h2>
        {abrechenbar.length === 0 ? (
          <div className="leer">
            <Zeichen name="haken" className="size-6" />
            Alle erledigten Sitzungen stehen schon auf einer Honorarnote.
          </div>
        ) : (
          <>
            {/* Ab der 11. Sitzung verlangt die ÖGK eine Bewilligung (https://oegk.at/psyche). */}
            <p className="text-muted text-xs">
              Erledigte und ausgefallene Sitzungen ohne Honorarnote, wer am längsten wartet zuerst.
              Spätestens nach der 10. Sitzung abrechnen, weil die Kasse ab der 11. eine Bewilligung
              verlangt.
            </p>
            <div className="grid gap-4 lg:grid-cols-2">
              {abrechenbar.map((p) => (
                <section
                  key={p.patientId}
                  aria-label={`Abrechenbar: ${p.patientName}`}
                  className="karte flex flex-col gap-3"
                >
                  <div className="flex items-baseline gap-2">
                    <Link href={`/patienten/${p.patientId}`} className="verweis font-semibold">
                      {p.patientName}
                    </Link>
                    <span className="flex-1 text-muted text-sm">
                      {p.sitzungen.length} {p.sitzungen.length === 1 ? "Sitzung" : "Sitzungen"}
                    </span>
                    <span className="font-semibold tabular-nums">{euro(p.summeCent)}</span>
                  </div>
                  {therapeutisch ? (
                    <Formular
                      aktion={honorarnoteAusstellen}
                      knopf="Honorarnote ausstellen"
                      className="flex flex-col gap-3"
                    >
                      <input type="hidden" name="patientId" value={p.patientId} />
                      <RechnungsortWahl praxis={praxis} orte={praxis.ortAnschriften} />
                      <ul className="flex flex-col gap-2 text-sm">
                        {p.sitzungen.map((t) => (
                          <li key={t.id}>
                            <label className="flex items-center gap-3">
                              <input
                                type="checkbox"
                                name="terminIds"
                                value={t.id}
                                defaultChecked
                                className="size-4 accent-akzent"
                              />
                              <span className="tabular-nums">
                                {formatDatum(datumIso(t.beginn))}
                              </span>
                              <span className="flex-1 text-muted">{t.bezeichnung}</span>
                              {t.bezahltAm && <BezahltAbzeichen />}
                              <span className="tabular-nums">{euro(t.honorarCent)}</span>
                            </label>
                          </li>
                        ))}
                      </ul>
                    </Formular>
                  ) : (
                    <ul className="flex flex-col gap-2 text-sm">
                      {p.sitzungen.map((t) => (
                        <li key={t.id} className="flex items-center gap-3">
                          <span className="tabular-nums">{formatDatum(datumIso(t.beginn))}</span>
                          <span className="flex-1 text-muted">{t.bezeichnung}</span>
                          {t.bezahltAm && <BezahltAbzeichen />}
                          <span className="tabular-nums">{euro(t.honorarCent)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              ))}
            </div>
          </>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="abschnitt-titel">Ausgestellt</h2>
          {noten.length > 0 && (
            <nav className="reiter" aria-label="Status">
              {(Object.keys(FILTER) as Filter[]).map((f) => (
                <Link
                  key={f}
                  href={f === "alle" ? "/honorarnoten" : `/honorarnoten?status=${f}`}
                  aria-current={f === filter ? "page" : undefined}
                >
                  {FILTER[f]}
                  <span className="text-muted text-xs tabular-nums">
                    {noten.filter(PASST[f]).length}
                  </span>
                </Link>
              ))}
            </nav>
          )}
        </div>
        {sichtbar.length === 0 ? (
          <div className="leer">
            <Zeichen name="honorarnoten" className="size-6" />
            {noten.length === 0
              ? "Noch keine Honorarnoten ausgestellt."
              : "Keine Honorarnoten in dieser Ansicht."}
          </div>
        ) : (
          <div className="karte overflow-x-auto p-0">
            {/* Am Handy wird jede Zeile zu einer kleinen Karte; die Tabelle bleibt dieselbe. */}
            <table className="w-full text-sm max-md:block">
              <thead className="tabelle-kopf max-md:hidden">
                <tr>
                  <th className="px-5 py-3 font-medium">Nummer</th>
                  <th className="px-5 py-3 font-medium">Patient</th>
                  <th className="px-5 py-3 font-medium">Datum</th>
                  <th className="px-5 py-3 text-right font-medium">Betrag</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                  <th className="px-5 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line max-md:block">
                {sichtbar.map((n) => (
                  <tr
                    key={n.id}
                    className="transition hover:bg-leiste/70 max-md:grid max-md:grid-cols-[1fr_auto] max-md:gap-x-3 max-md:gap-y-1 max-md:px-4 max-md:py-3 max-md:[&>td]:p-0"
                  >
                    <td className="px-5 py-3 tabular-nums max-md:col-start-1 max-md:row-start-1 max-md:font-medium">
                      {therapeutisch ? (
                        <a
                          href={`/honorarnoten/${n.id}/pdf`}
                          target="_blank"
                          rel="noopener"
                          className="verweis"
                        >
                          {n.nummer}
                        </a>
                      ) : (
                        n.nummer
                      )}
                    </td>
                    <td className="px-5 py-3 max-md:col-start-1 max-md:row-start-2">
                      <Link href={`/patienten/${n.patientId}`} className="verweis">
                        {n.patientName}
                      </Link>
                    </td>
                    <td className="px-5 py-3 tabular-nums max-md:col-start-1 max-md:row-start-3 max-md:text-muted max-md:text-xs">
                      {formatDatum(n.ausgestelltAm)}
                    </td>
                    <td className="px-5 py-3 text-right tabular-nums max-md:col-start-2 max-md:row-start-1 max-md:font-medium">
                      {euro(n.summeCent)}
                    </td>
                    <td className="px-5 py-3 max-md:col-start-2 max-md:row-span-2 max-md:row-start-2 max-md:text-right md:whitespace-nowrap">
                      <NotenStatus bezahlt={n.bezahltAm} storniert={n.storniertAm} />
                      {n.bezahltAm && (
                        <span className="ml-2 text-muted text-xs">{formatDatum(n.bezahltAm)}</span>
                      )}
                      {n.offenCent > 0 && n.offenCent < n.summeCent && (
                        <span className="ml-2 text-muted text-xs">
                          teilweise bezahlt, offen {euro(n.offenCent)}
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3 max-md:col-span-2 max-md:row-start-4 max-md:pt-2!">
                      <div className="flex flex-wrap gap-2 md:flex-nowrap md:justify-end">
                        {therapeutisch && (
                          <a
                            href={`/honorarnoten/${n.id}/pdf`}
                            target="_blank"
                            rel="noopener"
                            className="knopf-zweit"
                          >
                            PDF
                          </a>
                        )}
                        {!n.storniertAm && !n.bezahltAm && zahlung.kasse && n.offenCent > 0 && (
                          <Kassieren ziel={{ honorarnoteId: n.id }} betragCent={n.offenCent} />
                        )}
                        {!n.storniertAm &&
                          (n.bezahltAm ? (
                            <AktionsKnopf
                              aktion={honorarnoteBezahlt}
                              felder={{ id: n.id, am: "" }}
                              text="Doch offen"
                            />
                          ) : (
                            <AktionsKnopf
                              aktion={honorarnoteBezahlt}
                              felder={{ id: n.id, am: heute }}
                              text="Bezahlt"
                            />
                          ))}
                        {therapeutisch && !n.storniertAm && (
                          <AktionsKnopf
                            aktion={honorarnoteStornieren}
                            felder={{ id: n.id }}
                            text="Stornieren"
                            klasse="knopf-gefahr"
                            bestaetigen={`Honorarnote ${n.nummer} stornieren? Die Nummer bleibt vergeben, die Sitzungen werden wieder abrechenbar.`}
                          />
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
