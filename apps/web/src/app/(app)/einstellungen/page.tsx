import {
  AktionsKnopf,
  AnschriftFelder,
  Auswahl,
  Feld,
  Formular,
  PlzOrtFelder,
} from "@/components/formular";
import { Seitenkopf } from "@/components/seitenkopf";
import {
  kasseSpeichern,
  kasseTrennen,
  mollieSpeichern,
  mollieTrennen,
  orteSpeichern,
  praxisSpeichern,
  sitzungsartLoeschen,
  sitzungsartSpeichern,
} from "@/server/aktionen";
import { praxisApi } from "@/server/lumiva";
import { OrtHinzufuegen, OrtZeile } from "./ort-zeile";
import { Sicherheit } from "./sicherheit";
import { StempelVorschau, UnterschriftHochladen } from "./stempel";

export default async function Einstellungen() {
  const lumiva = await praxisApi();
  const [e, arten] = await Promise.all([
    lumiva.praxis.einstellungen(),
    lumiva.praxis.sitzungsarten(),
  ]);
  const inhaber = e.rolle === "inhaber";
  const [kasse, mollie] = inhaber
    ? await Promise.all([lumiva.zahlungen.einstellungen(), lumiva.zahlungen.mollieEinstellungen()])
    : [null, null];
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Seitenkopf
        titel="Einstellungen"
        untertitel={inhaber ? undefined : "Nur der Inhaber ändert die Einstellungen der Praxis."}
      />
      <section className="karte flex flex-col gap-4">
        <h2 className="karten-titel">Praxis</h2>
        <p className="text-muted text-sm">
          Diese Angaben stehen auf neuen Honorarnoten. Bereits ausgestellte bleiben unverändert.
        </p>
        <Formular aktion={praxisSpeichern} knopf="Speichern">
          <fieldset disabled={!inhaber} className="flex flex-col gap-4">
            <Feld name="name" label="Name der Praxis" pflicht wert={e.name} />
            <AnschriftFelder pflicht wert={e} />
            <div className="grid gap-4 sm:grid-cols-2">
              <Feld
                name="berufsbezeichnung"
                label="Deine Berufsbezeichnung"
                wert={e.berufsbezeichnung}
              />
              <Feld
                name="behandlungsmethode"
                label="Behandlungsmethode"
                wert={e.behandlungsmethode}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Feld name="telefon" label="Telefon" typ="tel" wert={e.telefon} />
              <Feld name="email" label="E-Mail" typ="email" wert={e.email} />
            </div>
            <Feld name="iban" label="IBAN" wert={e.iban} placeholder="AT12 3456 7890 1234 5678" />
            <Feld
              name="stempelName"
              label="Name auf Stempel und Honorarnote"
              wert={e.stempelName}
              placeholder={e.kontoName}
              hinweis="Mit Titel, z. B. „Mag. Vorname Nachname“. Leer: der Name deines Kontos."
            />
            <label className="etikett">
              Stempel: Zeilen zwischen Name und Anschrift
              <textarea
                name="stempel"
                rows={3}
                defaultValue={e.stempel}
                placeholder={"Praxis für\nPsychotherapie\nHypnose"}
                className="eingabe"
              />
              <span className="font-normal text-muted text-xs">
                Der Stempel auf der Honorarnote: dein Name, diese Zeilen, die Rechnungsadresse des
                Orts der Sitzung und die Telefonnummer.
              </span>
            </label>
          </fieldset>
        </Formular>
      </section>
      {e.rolle !== "assistenz" && (
        <section className="karte flex flex-col gap-4">
          <h2 className="karten-titel">Stempel und Unterschrift</h2>
          <p className="text-muted text-sm">
            So stehen Stempel und Unterschrift auf neuen Honorarnoten, mit der Rechnungsadresse des
            Orts der Sitzung. Ausgestellte Noten behalten ihre.
          </p>
          <div className="flex flex-wrap justify-center gap-4 rounded-xl bg-leiste/60 p-4">
            {/* Ein Stempel je Rechnungsadresse: Praxis und Orte mit eigener Anschrift. */}
            {[
              ...new Set(
                [e, ...Object.values(e.ortAnschriften)].map(
                  (a) => `${a.strasse}, ${a.plz} ${a.ort}`,
                ),
              ),
            ].map((anschrift) => (
              <StempelVorschau
                key={anschrift}
                name={e.stempelName || e.kontoName}
                zeilen={e.stempel || e.berufsbezeichnung}
                anschrift={anschrift}
                telefon={e.telefon}
                unterschrift={e.unterschrift}
              />
            ))}
          </div>
          <UnterschriftHochladen vorhanden={!!e.unterschrift} />
        </section>
      )}
      <section className="karte flex flex-col gap-4">
        <h2 className="karten-titel">Orte und Rechnungsadressen</h2>
        <p className="text-muted text-sm">
          Wenn du an mehreren Orten arbeitest: Beim Termin wählst du dann den Ort, im Kalender zeigt
          ihn ein kleines Symbol. Mit Anschrift steht sie als Rechnungsadresse auf der Honorarnote,
          wenn die Sitzungen dort stattfanden; sonst die Anschrift der Praxis. Nur die
          Rechnungsadresse löschen: Straße, PLZ und Ort leeren; den Ort ganz löschen: „Löschen“.
          Beides gilt erst mit „Speichern“.
        </p>
        <Formular aktion={orteSpeichern} knopf="Speichern">
          <fieldset disabled={!inhaber} className="flex flex-col gap-4">
            {/* Nur die hinterlegten Orte; weitere mit „Ort hinzufügen“. */}
            {e.terminOrte.map((name) => {
              const a = e.ortAnschriften[name];
              return (
                <OrtZeile key={name} name={name} inhaber={inhaber}>
                  <Feld name="ortName" label="Ort" wert={name} />
                  <Feld name="ortStrasse" label="Straße" wert={a?.strasse ?? ""} />
                  <PlzOrtFelder
                    className="contents"
                    namen={{ plz: "ortPlz", ort: "ortOrt" }}
                    ortLabel="Ort laut Anschrift"
                    plz={a?.plz}
                    ort={a?.ort}
                  />
                </OrtZeile>
              );
            })}
            {inhaber && <OrtHinzufuegen leer={e.terminOrte.length === 0} />}
          </fieldset>
        </Formular>
      </section>
      <section className="karte flex flex-col gap-4">
        <h2 className="karten-titel">Sitzungsarten und Honorare</h2>
        {!inhaber && <p className="text-muted text-sm">Nur der Inhaber ändert Honorare.</p>}
        <fieldset disabled={!inhaber} className="flex flex-col gap-4">
          {/* Spaltenköpfe einmal oben statt in jeder Zeile; die Felder tragen eigene Namen. */}
          <div className="hidden grid-cols-[1fr_6rem_7rem_6rem_6.5rem] gap-2 border-line border-b pb-2 sm:mr-24 font-medium text-muted text-xs uppercase tracking-wide sm:grid">
            <span>Name</span>
            <span>Minuten</span>
            <span>Honorar €</span>
            <span>Aktiv</span>
            <span />
          </div>
          <ul className="-mt-2 flex flex-col divide-y divide-line">
            {arten.map((a) => (
              <li key={a.id} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-start">
                <Formular
                  aktion={sitzungsartSpeichern}
                  knopf="Speichern"
                  knopfKlasse="knopf-zweit w-full"
                  className="grid flex-1 grid-cols-3 items-start gap-2 sm:grid-cols-[1fr_6rem_7rem_6rem_6.5rem] [&>div]:col-span-3 [&>p]:col-span-full sm:[&>div]:col-span-1"
                >
                  <input type="hidden" name="id" value={a.id} />
                  <input
                    name="name"
                    aria-label="Name der Sitzungsart"
                    defaultValue={a.name}
                    className={`eingabe col-span-3 sm:col-span-1 ${a.aktiv ? "" : "text-muted"}`}
                    required
                  />
                  <input
                    name="dauerMinuten"
                    aria-label={`Minuten für ${a.name}`}
                    type="number"
                    min={10}
                    max={240}
                    defaultValue={a.dauerMinuten}
                    className="eingabe tabular-nums"
                    required
                  />
                  <input
                    name="honorar"
                    aria-label={`Honorar in Euro für ${a.name}`}
                    inputMode="decimal"
                    defaultValue={(a.honorarCent / 100).toFixed(2).replace(".", ",")}
                    className="eingabe tabular-nums"
                    required
                  />
                  <select
                    name="aktiv"
                    aria-label={`${a.name} aktiv`}
                    defaultValue={a.aktiv ? "ja" : "nein"}
                    className="eingabe"
                  >
                    <option value="ja">Aktiv</option>
                    <option value="nein">Inaktiv</option>
                  </select>
                </Formular>
                {inhaber && (
                  <AktionsKnopf
                    aktion={sitzungsartLoeschen}
                    felder={{ id: a.id }}
                    text="Löschen"
                    klasse="knopf-zweit w-full sm:w-22"
                    titel={`Sitzungsart „${a.name}“ löschen`}
                    bestaetigen={`„${a.name}“ löschen? Bestehende Termine und Honorarnoten behalten sie.`}
                  />
                )}
              </li>
            ))}
          </ul>
          <Formular
            aktion={sitzungsartSpeichern}
            knopf="Hinzufügen"
            knopfKlasse="knopf-zweit w-full"
            className="grid grid-cols-2 items-end gap-2 rounded-xl bg-leiste p-3 sm:grid-cols-[1fr_6rem_7rem_6.5rem] [&>div]:col-span-2 [&>p]:col-span-full sm:[&>div]:col-span-1"
            zuruecksetzen
          >
            <label className="etikett col-span-2 sm:col-span-1">
              Neue Sitzungsart
              <input name="name" className="eingabe" required placeholder="z. B. Gruppensitzung" />
            </label>
            <label className="etikett">
              Minuten
              <input
                name="dauerMinuten"
                type="number"
                min={10}
                max={240}
                defaultValue={50}
                className="eingabe"
                required
              />
            </label>
            <label className="etikett">
              Honorar €
              <input
                name="honorar"
                inputMode="decimal"
                className="eingabe"
                required
                placeholder="90,00"
              />
            </label>
          </Formular>
        </fieldset>
      </section>
      {kasse && (
        <section className="karte flex flex-col gap-4">
          <h2 className="karten-titel">Registrierkasse helloCash</h2>
          <p className="text-muted text-sm">
            Beim Kassieren bucht LUMIVA einen signierten Beleg in helloCash
            (Registrierkassenpflicht, § 131b BAO) und vermerkt die Zahlung. An helloCash gehen nur
            Betrag, Datum und Nummer der Honorarnote, nie Namen oder Diagnosen.
          </p>
          <p className="text-muted text-sm">
            Bar bucht LUMIVA gleich. Für <strong>Karte · Tap to Pay</strong> unten Mollie verbinden:
            Dann erscheint die Zahlung sofort in der Mollie-App am Handy. Ohne Mollie parkt LUMIVA
            den Beleg in helloCash, und du kassierst ihn in der helloCash-App unter „Geparkt“.
          </p>
          <p className="text-muted text-sm">
            Das API-Token legst du im helloCash-Backoffice unter Einstellungen → helloCash API an,
            mit den Berechtigungen invoices:write, invoices:read, parked_invoices:write,
            parked_invoices:read, employees:read und tax_rates:read.
          </p>
          {kasse.testmodus && (
            <p className="rounded-lg bg-amber-100 px-3 py-2 text-amber-900 text-sm dark:bg-amber-950 dark:text-amber-200">
              Testmodus: Bar-Belege werden als Test gebucht und zählen nicht als Umsatz. Einen
              geparkten Beleg bucht die helloCash-App so, wie die Kasse dort eingestellt ist.
            </p>
          )}
          <Formular aktion={kasseSpeichern} knopf="Speichern und prüfen">
            <Feld
              name="token"
              label="API-Token"
              typ="password"
              autoComplete="off"
              pflicht={!kasse.eingerichtet}
              hinweis={
                kasse.eingerichtet ? "Gespeichert. Leer lassen, um es zu behalten." : undefined
              }
            />
            <div className="grid gap-4 sm:grid-cols-2">
              {kasse.mitarbeiter.length > 0 ? (
                <Auswahl
                  name="kassierId"
                  label="Kassier"
                  wert={kasse.kassierId ? String(kasse.kassierId) : ""}
                  optionen={[
                    { wert: "", text: "Standard von helloCash" },
                    ...kasse.mitarbeiter.map((m) => ({ wert: String(m.id), text: m.name })),
                  ]}
                />
              ) : (
                <input type="hidden" name="kassierId" value={kasse.kassierId ?? ""} />
              )}
              <Feld
                name="steuersatz"
                label="Steuersatz in %"
                typ="number"
                wert={kasse.steuersatz}
                hinweis="0 %: Psychotherapie ist umsatzsteuerfrei (§ 6 Abs. 1 Z 19 UStG). Der Satz muss in helloCash aktiv sein."
              />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="testmodus"
                defaultChecked={kasse.testmodus}
                className="size-4 accent-akzent"
              />
              Testmodus (Belege zählen nicht als Umsatz)
            </label>
          </Formular>
          {kasse.eingerichtet && (
            <div>
              <AktionsKnopf
                aktion={kasseTrennen}
                felder={{}}
                text="helloCash trennen"
                klasse="knopf-gefahr"
                bestaetigen="helloCash trennen? Das Token wird aus LUMIVA entfernt. Gebuchte Belege bleiben in helloCash."
              />
            </div>
          )}
        </section>
      )}
      {kasse?.eingerichtet && mollie && (
        <section className="karte flex flex-col gap-4">
          <h2 className="karten-titel">Tap to Pay mit Mollie</h2>
          <p className="text-muted text-sm">
            Bei „Karte · Tap to Pay“ schickt LUMIVA den Betrag direkt an die Mollie-App am Handy;
            dort hält der Patient die Karte oder das Handy hin. Ist bezahlt, bucht LUMIVA den Beleg
            in helloCash. An Mollie gehen nur Betrag, Datum bzw. Nummer der Honorarnote.
          </p>
          <ol className="list-decimal space-y-1 pl-5 text-muted text-sm">
            <li>
              Mollie-App am Handy installieren, mit dem Mollie-Konto anmelden, Tap to Pay
              aktivieren.
            </li>
            <li>
              Im Mollie-Dashboard unter Entwickler → API-Schlüssel den Live-Schlüssel kopieren (zum
              Ausprobieren den Test-Schlüssel) und hier einfügen.
            </li>
            <li>Gerät wählen, auf dem kassiert wird.</li>
          </ol>
          {mollie.test && (
            <p className="rounded-lg bg-amber-100 px-3 py-2 text-amber-900 text-sm dark:bg-amber-950 dark:text-amber-200">
              Test-Schlüssel: Es wird nicht wirklich abgebucht, die Belege bucht LUMIVA als Test.
            </p>
          )}
          <Formular aktion={mollieSpeichern} knopf="Speichern und prüfen">
            <Feld
              name="schluessel"
              label="Mollie-API-Schlüssel"
              typ="password"
              autoComplete="off"
              pflicht={!mollie.eingerichtet}
              hinweis={
                mollie.eingerichtet
                  ? "Gespeichert. Leer lassen, um ihn zu behalten."
                  : "Beginnt mit live_ oder test_."
              }
            />
            {mollie.geraete.length > 0 && (
              <Auswahl
                name="terminalId"
                label="Gerät für Tap to Pay"
                wert={mollie.terminalId ?? ""}
                optionen={[
                  ...(mollie.terminalId ? [] : [{ wert: "", text: "Bitte wählen …" }]),
                  ...mollie.geraete.map((g) => ({ wert: g.id, text: g.name })),
                ]}
              />
            )}
          </Formular>
          {mollie.eingerichtet && (
            <div>
              <AktionsKnopf
                aktion={mollieTrennen}
                felder={{}}
                text="Mollie trennen"
                klasse="knopf-gefahr"
                bestaetigen="Mollie trennen? Danach wird mit Karte wieder über „Geparkt“ in helloCash kassiert."
              />
            </div>
          )}
        </section>
      )}
      <Sicherheit />
    </div>
  );
}
