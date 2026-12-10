import type { Ausgaben } from "@lumiva/api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { View } from "react-native";
import { Diktat, type Entwurf } from "@/components/diktat";
import { ThemedText } from "@/components/themed-text";
import {
  Abzeichen,
  Chips,
  Eingabe,
  Etikett,
  Fehler,
  Karte,
  Knopf,
  Laden,
  Reihe,
  Trenner,
} from "@/components/ui";
import { Spacing } from "@/constants/theme";
import { bestaetigen } from "@/lib/bestaetigen";
import { fehlerText, formatDatum, uhrzeit, wienDatum } from "@/lib/format";
import type { Termin } from "@/lib/termine";
import { useTRPC } from "@/lib/trpc";

type Eintrag = Ausgaben["doku"]["liste"][number];
type Art = Eintrag["art"];
type Ansicht = "zusammenfassungen" | "transkripte" | "papierkorb";

const ANSICHT: Record<Ansicht, { titel: string; leer: string }> = {
  zusammenfassungen: { titel: "Einträge", leer: "Noch keine Einträge." },
  transkripte: {
    titel: "Transkripte",
    leer: "Noch keine Transkripte. Sie entstehen mit „Diktat aufnehmen“ oder „Sitzung aufnehmen“.",
  },
  papierkorb: { titel: "Papierkorb", leer: "Der Papierkorb ist leer." },
};

const DOKU_ART: Record<Art, string> = {
  erstgespraech: "Erstgespräch",
  verlauf: "Verlauf",
  abschluss: "Abschluss",
  notiz: "Notiz",
};

function anhaengen(alt: string, neu: string) {
  return alt.trim() ? `${alt.trim()}\n\n${neu}` : neu;
}

/**
 * Dokumentation in der Patientenakte, wie in der Web-App: Eintrag schreiben (auch per Diktat),
 * Einträge lesen, bearbeiten, löschen und wiederherstellen. Nur für Therapeuten; die Assistenz
 * sieht keine Akteninhalte. Die Einträge bleiben nur im Speicher (React Query), nie auf dem Gerät.
 */
export function Doku({
  patientId,
  sitzungen,
  sitzungErlaubt,
}: {
  patientId: string;
  sitzungen: Termin[];
  sitzungErlaubt: boolean;
}) {
  const trpc = useTRPC();
  const liste = useQuery(trpc.doku.liste.queryOptions({ patientId }));
  // Ob die KI eingerichtet ist, ändert sich nur mit der Server-Konfiguration.
  const ki = useQuery({
    ...trpc.ki.verfuegbar.queryOptions(),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const [ansicht, setAnsicht] = useState<Ansicht>("zusammenfassungen");

  if (liste.isPending) return <Laden />;
  if (liste.error) return <Fehler text={fehlerText(liste.error)} />;
  const aktiv = liste.data.filter((e) => !e.geloeschtAm);
  const gruppen: Record<Ansicht, Eintrag[]> = {
    zusammenfassungen: aktiv,
    transkripte: aktiv.filter((e) => e.transkript),
    papierkorb: liste.data.filter((e) => e.geloeschtAm),
  };
  const sichtbar = gruppen[ansicht];

  return (
    <View style={{ gap: Spacing.two }}>
      <Etikett text="Dokumentation" />
      <NeuerEintrag
        patientId={patientId}
        sitzungen={sitzungen}
        ersterEintrag={aktiv.length === 0}
        kiVerfuegbar={ki.data === true}
        sitzungErlaubt={sitzungErlaubt}
      />
      <Chips
        beschriftung="Einträge"
        optionen={(Object.keys(ANSICHT) as Ansicht[]).map((a) => ({
          wert: a,
          text:
            gruppen[a].length > 0 ? `${ANSICHT[a].titel} ${gruppen[a].length}` : ANSICHT[a].titel,
        }))}
        wert={ansicht}
        aendern={setAnsicht}
      />
      {ansicht === "papierkorb" && (
        <ThemedText type="small" themeColor="textSecondary">
          Gelöschte Einträge bleiben wegen der Aufbewahrungspflicht (§ 18 PThG 2024) erhalten und
          lassen sich wiederherstellen.
        </ThemedText>
      )}
      {sichtbar.length === 0 ? (
        <ThemedText type="small" themeColor="textSecondary">
          {ANSICHT[ansicht].leer}
        </ThemedText>
      ) : (
        <Karte style={{ gap: 12 }}>
          {sichtbar.map((e, i) => (
            <View key={`${ansicht}-${e.id}`} style={{ gap: Spacing.two }}>
              {i > 0 && <Trenner />}
              <EintragAnzeige
                patientId={patientId}
                eintrag={e}
                feld={ansicht === "transkripte" ? "transkript" : "inhalt"}
              />
            </View>
          ))}
        </Karte>
      )}
    </View>
  );
}

function NeuerEintrag({
  patientId,
  sitzungen,
  ersterEintrag,
  kiVerfuegbar,
  sitzungErlaubt,
}: {
  patientId: string;
  sitzungen: Termin[];
  ersterEintrag: boolean;
  kiVerfuegbar: boolean;
  sitzungErlaubt: boolean;
}) {
  const trpc = useTRPC();
  const qc = useQueryClient();
  const [art, setArt] = useState<Art>(ersterEintrag ? "erstgespraech" : "verlauf");
  // Wie in der Web-App: die letzte Sitzung vorgeschlagen, zur Wahl die letzten drei.
  // undefined: noch nicht gewählt, dann gilt die letzte Sitzung (auch wenn sie später lädt).
  const [gewaehlterTermin, setTerminId] = useState<string>();
  const terminId = gewaehlterTermin ?? sitzungen[0]?.id ?? "";
  const [inhalt, setInhalt] = useState("");
  const [transkript, setTranskript] = useState("");
  const anlegen = useMutation(
    trpc.doku.anlegen.mutationOptions({
      onSuccess: () => {
        setInhalt("");
        // Nach dem ersten Eintrag ist „Verlauf“ die Vorgabe, wie in der Web-App.
        setArt((a) => (a === "erstgespraech" ? "verlauf" : a));
        setTranskript("");
        qc.invalidateQueries(trpc.doku.liste.queryFilter({ patientId }));
      },
    }),
  );

  function entwurfUebernehmen(e: Entwurf) {
    setInhalt((alt) => anhaengen(alt, e.entwurf));
    if (e.transkript) setTranskript((alt) => anhaengen(alt, e.transkript));
  }

  return (
    <Karte style={{ gap: Spacing.two }}>
      <Chips
        beschriftung="Art"
        optionen={(Object.keys(DOKU_ART) as Art[]).map((a) => ({ wert: a, text: DOKU_ART[a] }))}
        wert={art}
        aendern={setArt}
      />
      {sitzungen.length > 0 && (
        <>
          <ThemedText type="small" themeColor="textSecondary">
            Zur Sitzung
          </ThemedText>
          <Chips
            beschriftung="Zur Sitzung"
            optionen={[
              ...sitzungen.slice(0, 3).map((t) => ({
                wert: t.id,
                text: `${formatDatum(wienDatum(t.beginn))} ${uhrzeit(t.beginn)}`,
              })),
              { wert: "", text: "Keine" },
            ]}
            wert={terminId}
            aendern={setTerminId}
          />
        </>
      )}
      {kiVerfuegbar && (
        <Diktat
          patientId={patientId}
          art={art}
          sitzungErlaubt={sitzungErlaubt}
          fertig={entwurfUebernehmen}
        />
      )}
      <Eingabe
        accessibilityLabel="Eintrag"
        placeholder="Verlauf, Interventionen, Vereinbarungen …"
        multiline
        value={inhalt}
        onChangeText={setInhalt}
        style={{ minHeight: inhalt.length > 200 ? 220 : 110, textAlignVertical: "top" }}
      />
      {transkript !== "" && (
        <>
          <ThemedText type="small" themeColor="textSecondary">
            Transkript (wörtlich, wird mitgespeichert)
          </ThemedText>
          <Eingabe
            accessibilityLabel="Transkript"
            multiline
            value={transkript}
            onChangeText={setTranskript}
            style={{ minHeight: 160, textAlignVertical: "top" }}
          />
        </>
      )}
      {anlegen.error && <Fehler text={fehlerText(anlegen.error)} />}
      <Knopf
        text="Eintrag speichern"
        deaktiviert={!inhalt.trim() || anlegen.isPending}
        onPress={() =>
          anlegen.mutate({
            patientId,
            art,
            inhalt,
            terminId: terminId || undefined,
            transkript: transkript.trim() || undefined,
          })
        }
      />
    </Karte>
  );
}

function EintragAnzeige({
  patientId,
  eintrag: e,
  feld,
}: {
  patientId: string;
  eintrag: Eintrag;
  feld: "inhalt" | "transkript";
}) {
  const trpc = useTRPC();
  const qc = useQueryClient();
  const text = (feld === "transkript" ? e.transkript : e.inhalt) ?? "";
  const [entwurf, setEntwurf] = useState<string | null>(null);
  const neuLaden = () => qc.invalidateQueries(trpc.doku.liste.queryFilter({ patientId }));
  const bearbeiten = useMutation(trpc.doku.bearbeiten.mutationOptions({ onSuccess: neuLaden }));
  const loeschen = useMutation(trpc.doku.loeschen.mutationOptions({ onSuccess: neuLaden }));
  const wiederherstellen = useMutation(
    trpc.doku.wiederherstellen.mutationOptions({ onSuccess: neuLaden }),
  );
  const fehler = bearbeiten.error ?? loeschen.error ?? wiederherstellen.error;

  return (
    <View style={{ gap: Spacing.one }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        <ThemedText type="smallBold">{DOKU_ART[e.art]}</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          {formatDatum(wienDatum(e.erstelltAm))}
          {e.geaendertAm && ` · geändert ${formatDatum(wienDatum(e.geaendertAm))}`}
          {e.geloeschtAm && ` · gelöscht ${formatDatum(wienDatum(e.geloeschtAm))}`}
        </ThemedText>
        {e.diagnoseIcd10?.split(", ").map((code) => (
          <Abzeichen key={code} text={code} art="geplant" />
        ))}
      </View>
      {entwurf === null ? (
        <ThemedText type="small" selectable>
          {text}
        </ThemedText>
      ) : (
        <Eingabe
          accessibilityLabel={
            feld === "transkript" ? "Transkript bearbeiten" : "Eintrag bearbeiten"
          }
          multiline
          autoFocus
          value={entwurf}
          onChangeText={setEntwurf}
          style={{ minHeight: 160, textAlignVertical: "top" }}
        />
      )}
      {fehler && <Fehler text={fehlerText(fehler)} />}
      <Reihe>
        {e.geloeschtAm ? (
          <Knopf
            text="Wiederherstellen"
            art="zweit"
            deaktiviert={wiederherstellen.isPending}
            onPress={() => wiederherstellen.mutate({ id: e.id })}
          />
        ) : entwurf === null ? (
          <>
            <Knopf text="Bearbeiten" art="zweit" onPress={() => setEntwurf(text)} />
            <Knopf
              text="Löschen"
              art="gefahr"
              deaktiviert={loeschen.isPending}
              onPress={async () => {
                if (
                  await bestaetigen(
                    "Willst du diesen Eintrag wirklich löschen? Er kommt in den Papierkorb und lässt sich dort wiederherstellen.",
                  )
                )
                  loeschen.mutate({ id: e.id });
              }}
            />
          </>
        ) : (
          <>
            <Knopf
              text="Speichern"
              deaktiviert={bearbeiten.isPending || (feld === "inhalt" && !entwurf.trim())}
              onPress={() =>
                bearbeiten.mutate(
                  { id: e.id, [feld]: entwurf },
                  { onSuccess: () => setEntwurf(null) },
                )
              }
            />
            <Knopf text="Abbrechen" art="zweit" onPress={() => setEntwurf(null)} />
          </>
        )}
      </Reihe>
    </View>
  );
}
