"use client";
import { plzNachschlagen } from "@lumiva/domain";
import {
  type ReactNode,
  startTransition,
  useActionState,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import type { Ergebnis } from "@/server/aktionen";
import { Zeichen } from "./zeichen";

type Aktion = (vorher: Ergebnis, daten: FormData) => Promise<Ergebnis>;

/** Formular für eine Server-Aktion: zeigt Fehler, sperrt den Knopf während des Speicherns. */
export function Formular({
  aktion,
  children,
  knopf,
  knopfKlasse = "knopf",
  className = "flex flex-col gap-4",
  zuruecksetzen = false,
  trotzKnopf = "Trotzdem speichern",
  erfolg,
}: {
  aktion: Aktion;
  children?: ReactNode;
  /** Absendeknopf unten; ohne: eigene Absendeknöpfe im Formular (z. B. einer je Zeile). */
  knopf?: string;
  knopfKlasse?: string;
  className?: string;
  /** Felder nach Erfolg leeren, z. B. bei „Aufgabe hinzufügen“. */
  zuruecksetzen?: boolean;
  /** Knopf unter einer Warnung (z. B. Überschneidung), der mit `trotz=ja` erneut absendet. */
  trotzKnopf?: string;
  /** Nach Erfolg kurz ein Häkchen mit diesem Text über dem Bildschirm, z. B. „Termin angelegt“. */
  erfolg?: string;
}) {
  const [ergebnis, ausfuehren, laeuft] = useActionState(aktion, null);
  const ref = useRef<HTMLFormElement>(null);
  // Zählt die Erfolge, damit das Häkchen auch beim zweiten Termin wieder erscheint.
  const [erfolge, setErfolge] = useState(0);
  useEffect(() => {
    if (ergebnis?.ok) setErfolge((n) => n + 1);
    if (zuruecksetzen && ergebnis?.ok) ref.current?.reset();
  }, [ergebnis, zuruecksetzen]);
  return (
    <form
      ref={ref}
      // Nicht über action={…}: React leert sonst nach jedem Absenden das Formular,
      // auch bei einem Fehler, und alle Eingaben wären weg.
      onSubmit={(e) => {
        e.preventDefault();
        // Mit dem gedrückten Knopf: Sein name/value zählt mit, z. B. welche Zeile gemeint ist.
        const daten = new FormData(e.currentTarget, e.nativeEvent.submitter);
        startTransition(() => ausfuehren(daten));
      }}
      className={className}
    >
      {children}
      {erfolg && erfolge > 0 && <Haekchen key={erfolge} text={erfolg} />}
      {ergebnis?.fehler && (
        <p
          role="alert"
          className="rounded-lg bg-red-50 px-3 py-2 text-red-800 text-sm dark:bg-red-950 dark:text-red-200"
        >
          {ergebnis.fehler}
        </p>
      )}
      {ergebnis?.ok && ergebnis.hinweis && (
        <p role="status" className="text-muted text-sm">
          {ergebnis.hinweis}
        </p>
      )}
      {ergebnis?.warnung && (
        <div role="alert" className="hinweis-box flex-col gap-2">
          <span className="flex gap-2">
            <Zeichen name="hinweis" className="mt-0.5 size-4 shrink-0" />
            {ergebnis.warnung}
          </span>
          {/* Kein Absendeknopf: Enter in einem Feld soll weiter prüfen, nicht „trotzdem“ speichern. */}
          <button
            type="button"
            className="knopf-zweit self-start"
            disabled={laeuft}
            onClick={() => {
              const form = ref.current;
              if (!form?.reportValidity()) return;
              const daten = new FormData(form);
              daten.set("trotz", "ja");
              startTransition(() => ausfuehren(daten));
            }}
          >
            {trotzKnopf}
          </button>
        </div>
      )}
      {knopf && (
        <div>
          <button type="submit" className={knopfKlasse} disabled={laeuft}>
            {laeuft ? "Einen Moment …" : knopf}
          </button>
        </div>
      )}
    </form>
  );
}

/** Häkchen in der Bildschirmmitte, blendet sich nach gut einer Sekunde selbst aus. */
function Haekchen({ text }: { text: string }) {
  const [weg, setWeg] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setWeg(true), 1500);
    return () => clearTimeout(t);
  }, []);
  if (weg) return null;
  return (
    <div role="status" className="pointer-events-none fixed inset-0 z-50 grid place-items-center">
      <div className="flex animate-bestaetigt flex-col items-center gap-3 rounded-3xl bg-white/95 px-8 py-6 shadow-xl dark:bg-zinc-900/95">
        <span className="grid size-16 place-items-center rounded-full bg-emerald-600 text-white">
          <Zeichen name="haken" className="size-9" />
        </span>
        <span className="font-semibold">{text}</span>
      </div>
    </div>
  );
}

export function Feld({
  name,
  label,
  typ = "text",
  wert,
  pflicht = false,
  hinweis,
  ...rest
}: {
  name: string;
  label: string;
  typ?: string;
  wert?: string | number | null;
  pflicht?: boolean;
  hinweis?: string;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "name" | "type" | "defaultValue">) {
  return (
    <label className="etikett">
      <span>
        {label}
        {pflicht && <span className="text-akzent"> *</span>}
      </span>
      <input
        name={name}
        type={typ}
        defaultValue={wert ?? undefined}
        required={pflicht}
        className="eingabe"
        {...rest}
      />
      {hinweis && <span className="font-normal text-muted text-xs">{hinweis}</span>}
    </label>
  );
}

export function Auswahl({
  name,
  label,
  optionen,
  wert,
  pflicht = false,
}: {
  name: string;
  label: string;
  optionen: { wert: string; text: string }[];
  wert?: string | null;
  pflicht?: boolean;
}) {
  return (
    <label className="etikett">
      <span>
        {label}
        {pflicht && <span className="text-akzent"> *</span>}
      </span>
      <select name={name} defaultValue={wert ?? undefined} required={pflicht} className="eingabe">
        {optionen.map((o) => (
          <option key={o.wert} value={o.wert}>
            {o.text}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Ein einzelner Knopf, der eine Server-Aktion auslöst (z. B. „Sitzung beendet“). */
export function AktionsKnopf({
  aktion,
  felder,
  text,
  klasse = "knopf-zweit",
  bestaetigen,
  titel,
}: {
  aktion: Aktion;
  felder: Record<string, string>;
  text: ReactNode;
  klasse?: string;
  bestaetigen?: string;
  /** Beschriftung für Knöpfe, die nur ein Symbol zeigen. */
  titel?: string;
}) {
  const [ergebnis, ausfuehren, laeuft] = useActionState(aktion, null);
  return (
    <form
      action={ausfuehren}
      onSubmit={(e) => {
        if (bestaetigen && !window.confirm(bestaetigen)) e.preventDefault();
      }}
      className="inline-flex flex-col gap-1"
    >
      {Object.entries(felder).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <button type="submit" className={klasse} disabled={laeuft} title={titel} aria-label={titel}>
        {laeuft ? "…" : text}
      </button>
      {ergebnis?.fehler && (
        <span className="max-w-xs text-red-700 text-xs dark:text-red-300">{ergebnis.fehler}</span>
      )}
    </form>
  );
}

/** Straße mit Hausnummer, darunter PLZ und Ort nebeneinander. */
export function AnschriftFelder({
  wert,
  pflicht = false,
  autoComplete = true,
}: {
  wert?: { strasse: string; plz: string; ort: string };
  pflicht?: boolean;
  /** Bei Patientendaten aus, damit der Browser keine eigenen Adressen vorschlägt. */
  autoComplete?: boolean;
}) {
  return (
    <>
      <Feld
        name="strasse"
        label="Straße und Hausnummer"
        pflicht={pflicht}
        wert={wert?.strasse}
        placeholder="Musterstraße 1/3"
        autoComplete={autoComplete ? "street-address" : "off"}
      />
      <PlzOrtFelder
        className="grid grid-cols-[7rem_1fr] gap-4"
        plz={wert?.plz}
        ort={wert?.ort}
        pflicht={pflicht}
        autoComplete={autoComplete}
      />
    </>
  );
}

/** Das Verzeichnis ist gut 250 KB groß und wird erst beim Tippen einer PLZ geladen. */
let verzeichnis: Promise<Record<string, string[]>> | undefined;
function plzVerzeichnis() {
  verzeichnis ??= import("@lumiva/domain/plz-at.json").then((m) => m.default);
  return verzeichnis;
}

/**
 * PLZ und Ort: Zur PLZ wird der Ort nachgeschlagen und eingetragen, solange er leer ist oder
 * noch vom Nachschlagen stammt; von Hand Geschriebenes bleibt. Weitere Orte zur PLZ als Vorschläge.
 */
export function PlzOrtFelder({
  plz,
  ort,
  namen = { plz: "plz", ort: "ort" },
  ortLabel = "Ort",
  pflicht = false,
  autoComplete = true,
  className,
}: {
  plz?: string;
  ort?: string;
  namen?: { plz: string; ort: string };
  ortLabel?: string;
  pflicht?: boolean;
  autoComplete?: boolean;
  className?: string;
}) {
  const liste = useId();
  const rahmen = useRef<HTMLDivElement>(null);
  const eingetragen = useRef<string | null>(null);
  const [vorschlaege, setVorschlaege] = useState<string[]>([]);

  async function nachschlagen(wert: string) {
    const { postort, orte } = plzNachschlagen(await plzVerzeichnis(), wert);
    setVorschlaege(orte);
    const feld = rahmen.current?.querySelector<HTMLInputElement>(`input[name="${namen.ort}"]`);
    if (!feld || !postort) return;
    if (feld.value.trim() === "" || feld.value === eingetragen.current) {
      feld.value = postort;
      eingetragen.current = postort;
    }
  }

  return (
    <div ref={rahmen} className={className}>
      <Feld
        name={namen.plz}
        label="PLZ"
        pflicht={pflicht}
        wert={plz}
        inputMode="numeric"
        placeholder="1010"
        maxLength={10}
        autoComplete={autoComplete ? "postal-code" : "off"}
        onChange={(e) => {
          if (/^\d{4}$/.test(e.currentTarget.value.trim()))
            void nachschlagen(e.currentTarget.value);
          else setVorschlaege([]);
        }}
      />
      <Feld
        name={namen.ort}
        label={ortLabel}
        pflicht={pflicht}
        wert={ort}
        placeholder="Wien"
        list={vorschlaege.length > 1 ? liste : undefined}
        autoComplete={autoComplete ? "address-level2" : "off"}
      />
      <datalist id={liste}>
        {vorschlaege.map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
    </div>
  );
}
