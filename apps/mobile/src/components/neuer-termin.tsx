import { wienZuDate } from "@lumiva/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, useState } from "react";
import { Pressable } from "react-native";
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

const WIEDERHOLEN = [
  { wert: "1", text: "Einmalig" },
  ...[4, 8, 10, 12, 20].map((n) => ({ wert: String(n), text: `Wöchentlich, ${n}×` })),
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
  const [anzahl, setAnzahl] = useState("1");
  const [ort, setOrt] = useState<string>();
  const anlegen = useMutation(
    trpc.termine.anlegen.mutationOptions({
      onSuccess: () => {
        termineNeuLaden(qc, trpc);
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
      <Chips beschriftung="Wiederholen" optionen={WIEDERHOLEN} wert={anzahl} aendern={setAnzahl} />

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
            anzahl: Number(anzahl),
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
