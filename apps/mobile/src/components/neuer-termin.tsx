import { formatDatum, tageAddieren, wienZuDate } from "@lumiva/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, useState } from "react";
import { Alert, Pressable } from "react-native";
import { Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { euro, fehlerText } from "@/lib/format";
import { termineNeuLaden } from "@/lib/termine";
import { useTRPC } from "@/lib/trpc";
import { DatumWahl, UhrzeitFeld } from "./datum-zeit";
import { ThemedText } from "./themed-text";
import {
  Blatt,
  Chips,
  Eingabe,
  Etikett,
  Fehler,
  Karte,
  Knopf,
  Laden,
  Trenner,
  Zeichen,
} from "./ui";

export type Vorschlag = { datum: string; uhrzeit: string; patientId?: string };

/** Rhythmus in Wochen; 0 = einmalig. */
const WIEDERHOLEN = [
  { wert: "0", text: "Einmalig" },
  { wert: "1", text: "Jede Woche" },
  { wert: "2", text: "Alle 2 Wochen" },
  { wert: "3", text: "Alle 3 Wochen" },
  { wert: "4", text: "Alle 4 Wochen" },
];
const ENDE = [
  { wert: "anzahl", text: "Nach Anzahl" },
  { wert: "bis", text: "An einem Tag" },
] as const;
const ANZAHLEN = [4, 6, 8, 10, 12, 15, 20].map((n) => ({ wert: String(n), text: `${n} Termine` }));
const AUSLASSEN = [
  { wert: "ja", text: "Feiertage und Abwesenheiten auslassen" },
  { wert: "nein", text: "Nichts auslassen" },
];

/** „Neuer Termin“ als Blatt. Meldet beim Schließen den Tag des angelegten Termins. */
export function NeuerTermin({
  vorschlag,
  schliessen,
}: {
  vorschlag: Vorschlag | null;
  schliessen: (angelegtAm?: string) => void;
}) {
  return (
    <Blatt sichtbar={vorschlag !== null} titel="Neuer Termin" schliessen={() => schliessen()}>
      {/* Neuer Schlüssel je Vorschlag, damit das Formular frisch beginnt. */}
      {vorschlag && (
        <Formular
          key={`${vorschlag.datum}|${vorschlag.uhrzeit}|${vorschlag.patientId ?? ""}`}
          vorschlag={vorschlag}
          fertig={schliessen}
        />
      )}
    </Blatt>
  );
}

function Formular({
  vorschlag,
  fertig,
}: {
  vorschlag: Vorschlag;
  fertig: (angelegtAm?: string) => void;
}) {
  const trpc = useTRPC();
  const qc = useQueryClient();
  const patienten = useQuery(trpc.patienten.liste.queryOptions());
  const arten = useQuery(trpc.praxis.sitzungsarten.queryOptions());
  const orte = useQuery(trpc.praxis.orte.queryOptions());
  const [patientId, setPatientId] = useState(vorschlag.patientId);
  const [suche, setSuche] = useState("");
  const [artId, setArtId] = useState<string>();
  const [datum, setDatum] = useState(vorschlag.datum);
  const [zeit, setZeit] = useState<string | null>(vorschlag.uhrzeit);
  const [abstand, setAbstand] = useState("0");
  const [ende, setEnde] = useState<"anzahl" | "bis">("anzahl");
  const [anzahl, setAnzahl] = useState("10");
  const [bis, setBis] = useState(() => tageAddieren(vorschlag.datum, 12 * 7));
  const [auslassen, setAuslassen] = useState("ja");
  const [ort, setOrt] = useState<string>();
  const anlegen = useMutation(
    trpc.termine.anlegen.mutationOptions({
      onSuccess: (e) => {
        termineNeuLaden(qc, trpc);
        // Ausgelassene Tage einer Serie nennen, damit nichts still fehlt.
        if (e.ausgelassen.length > 0)
          Alert.alert(
            `${e.anzahl} Termine angelegt`,
            `Ausgelassen: ${e.ausgelassen.map((a) => `${formatDatum(a.datum)} (${a.grund})`).join(", ")}.`,
          );
        fertig(datum);
      },
    }),
  );

  if (patienten.isPending || arten.isPending || orte.isPending) return <Laden />;
  if (patienten.error) return <Fehler text={fehlerText(patienten.error)} />;
  if (arten.error) return <Fehler text={fehlerText(arten.error)} />;
  if (orte.error) return <Fehler text={fehlerText(orte.error)} />;
  // Hat die Praxis Orte, ist einer Pflicht (wie in der Web-App).
  const ortFehlt = orte.data.length > 0 && !ort;
  if (patienten.data.length === 0)
    return (
      <ThemedText type="small" themeColor="textSecondary">
        Lege zuerst einen Patienten an.
      </ThemedText>
    );

  const aktiveArten = arten.data.filter((a) => a.aktiv);
  const art =
    aktiveArten.find((a) => a.id === artId) ??
    aktiveArten.find((a) => a.name === "Einzelsitzung") ??
    aktiveArten[0];
  const patient = patienten.data.find((p) => p.id === patientId);
  const gesucht = suche.trim().toLowerCase();
  const treffer = patienten.data
    .filter((p) => `${p.vorname} ${p.nachname}`.toLowerCase().includes(gesucht))
    .slice(0, 8);

  return (
    <>
      <Etikett text="Patient" />
      {patient ? (
        <Karte style={{ flexDirection: "row", alignItems: "center" }}>
          <ThemedText style={{ flex: 1, fontWeight: "600" }}>
            {patient.nachname}, {patient.vorname}
          </ThemedText>
          <Knopf text="Ändern" art="zweit" onPress={() => setPatientId(undefined)} />
        </Karte>
      ) : (
        <>
          <Eingabe
            placeholder="Name suchen …"
            accessibilityLabel="Patient suchen"
            value={suche}
            onChangeText={setSuche}
            autoCorrect={false}
          />
          <Karte style={{ padding: 0, gap: 0 }}>
            {treffer.length === 0 && (
              <ThemedText type="small" themeColor="textSecondary" style={{ padding: 16 }}>
                Niemand gefunden.
              </ThemedText>
            )}
            {treffer.map((p, i) => (
              <Fragment key={p.id}>
                {i > 0 && <Trenner />}
                <PatientZeile
                  name={`${p.nachname}, ${p.vorname}`}
                  waehlen={() => setPatientId(p.id)}
                />
              </Fragment>
            ))}
          </Karte>
        </>
      )}

      <Etikett text="Sitzungsart" />
      {aktiveArten.length === 0 ? (
        <ThemedText type="small" themeColor="textSecondary">
          Keine Sitzungsart angelegt. Das geht in der Web-App unter Einstellungen.
        </ThemedText>
      ) : (
        <Chips
          beschriftung="Sitzungsart"
          optionen={aktiveArten.map((a) => ({
            wert: a.id,
            text: `${a.name} · ${a.dauerMinuten} Min. · ${euro(a.honorarCent)}`,
          }))}
          wert={art?.id}
          aendern={setArtId}
        />
      )}

      <Etikett text="Datum" />
      <DatumWahl wert={datum} aendern={setDatum} />
      <Etikett text="Uhrzeit" />
      <UhrzeitFeld anfang={vorschlag.uhrzeit} aendern={setZeit} />

      {orte.data.length > 0 && (
        <>
          <Etikett text="Ort" />
          <Chips
            beschriftung="Ort"
            optionen={orte.data.map((o) => ({ wert: o, text: o }))}
            wert={ort}
            aendern={setOrt}
          />
        </>
      )}

      <Etikett text="Wiederholen" />
      <Chips
        beschriftung="Wiederholen"
        optionen={WIEDERHOLEN}
        wert={abstand}
        aendern={setAbstand}
      />
      {abstand !== "0" && (
        <>
          <Etikett text="Endet" />
          <Chips beschriftung="Endet" optionen={[...ENDE]} wert={ende} aendern={setEnde} />
          {ende === "anzahl" ? (
            <Chips beschriftung="Anzahl" optionen={ANZAHLEN} wert={anzahl} aendern={setAnzahl} />
          ) : (
            <DatumWahl wert={bis < datum ? datum : bis} aendern={setBis} />
          )}
          <Chips
            beschriftung="Auslassen"
            optionen={AUSLASSEN}
            wert={auslassen}
            aendern={setAuslassen}
          />
        </>
      )}

      {anlegen.error && <Fehler text={fehlerText(anlegen.error)} />}
      <Knopf
        text="Termin anlegen"
        deaktiviert={!patient || !art || !zeit || ortFehlt || anlegen.isPending}
        onPress={() => {
          if (!patient || !art || !zeit) return;
          anlegen.mutate({
            patientId: patient.id,
            sitzungsartId: art.id,
            beginn: wienZuDate(datum, zeit),
            ...(abstand === "0"
              ? { anzahl: 1 }
              : {
                  abstandWochen: Number(abstand),
                  ...(ende === "bis"
                    ? { bis: bis < datum ? datum : bis }
                    : { anzahl: Number(anzahl) }),
                  auslassen: auslassen === "ja",
                }),
            ort: ort ?? null,
          });
        }}
      />
    </>
  );
}

function PatientZeile({ name, waehlen }: { name: string; waehlen: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={waehlen}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: Spacing.two,
        padding: Spacing.three,
        backgroundColor: pressed ? theme.backgroundElement : "transparent",
      })}
    >
      <ThemedText style={{ flex: 1 }}>{name}</ThemedText>
      <Zeichen name="plus" farbe="textSecondary" groesse={16} />
    </Pressable>
  );
}
