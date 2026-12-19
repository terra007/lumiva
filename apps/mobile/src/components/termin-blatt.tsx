import { wienDatum, wienZuDate } from "@lumiva/domain";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { Spacing } from "@/constants/theme";
import { bestaetigen } from "@/lib/bestaetigen";
import { centAus, datumMitTag, euro, fehlerText, formatDatum, STATUS, uhrzeit } from "@/lib/format";
import { type Termin, termineNeuLaden } from "@/lib/termine";
import { useTRPC } from "@/lib/trpc";
import { DatumWahl, UhrzeitFeld } from "./datum-zeit";
import { TerminHonorarnote } from "./honorarnote";
import { KassierenKnopf } from "./kassieren";
import { ThemedText } from "./themed-text";
import { Abzeichen, Blatt, Eingabe, Etikett, Fehler, Knopf, Trenner } from "./ui";

/** Details eines Termins: Status setzen, kassieren, verschieben, löschen. */
export function TerminBlatt({
  termin,
  schliessen,
}: {
  termin: Termin | undefined;
  schliessen: () => void;
}) {
  return (
    <Blatt sichtbar={termin !== undefined} titel="Termin" schliessen={schliessen}>
      {termin && <Inhalt key={termin.id} termin={termin} schliessen={schliessen} />}
    </Blatt>
  );
}

function Inhalt({ termin: t, schliessen }: { termin: Termin; schliessen: () => void }) {
  const trpc = useTRPC();
  const qc = useQueryClient();
  const [ausfall, setAusfall] = useState("");
  const [datum, setDatum] = useState(wienDatum(t.beginn));
  const [zeit, setZeit] = useState<string | null>(uhrzeit(t.beginn));
  const fertig = () => termineNeuLaden(qc, trpc);
  // Nach „Sitzung beendet“ gleich fragen, wie bezahlt wird.
  const [gleichKassieren, setGleichKassieren] = useState(false);
  const status = useMutation(
    trpc.termine.status.mutationOptions({
      onSuccess: (_, v) => {
        setGleichKassieren(v.status === "erledigt");
        return fertig();
      },
    }),
  );
  const verschieben = useMutation(trpc.termine.verschieben.mutationOptions({ onSuccess: fertig }));
  const loeschen = useMutation(
    trpc.termine.loeschen.mutationOptions({
      onSuccess: async () => {
        schliessen();
        await fertig();
      },
    }),
  );
  const fehler = status.error ?? verschieben.error ?? loeschen.error;
  const laeuft = status.isPending || verschieben.isPending || loeschen.isPending;
  const ausfallCent = centAus(ausfall);

  return (
    <>
      <View style={{ gap: Spacing.one }}>
        <Pressable
          accessibilityRole="link"
          onPress={() => {
            schliessen();
            router.push({ pathname: "/patient/[id]", params: { id: t.patientId } });
          }}
        >
          <ThemedText type="subtitle" themeColor="akzentText">
            {t.patientName}
          </ThemedText>
        </Pressable>
        <ThemedText
          type="small"
          themeColor="textSecondary"
          style={{ fontVariant: ["tabular-nums"] }}
        >
          {datumMitTag(wienDatum(t.beginn))}, {uhrzeit(t.beginn)}–{uhrzeit(t.ende)}
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          {t.sitzungsart} · {euro(t.honorarCent)}
          {t.status === "nicht_erschienen" && t.ausfallhonorarCent !== null
            ? ` · Ausfallhonorar ${euro(t.ausfallhonorarCent)}`
            : ""}
        </ThemedText>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: Spacing.two }}>
        <Abzeichen text={STATUS[t.status] ?? t.status} art={t.status} />
        {t.bezahltAm && <Abzeichen text={`Bezahlt am ${formatDatum(t.bezahltAm)}`} art="akzent" />}
        {t.serieId && <Abzeichen text="Serie" art="geplant" />}
      </View>
      <KassierenKnopf
        // Neu aufbauen, damit es nach „Sitzung beendet“ gleich aufgeklappt beginnt.
        key={gleichKassieren ? "nach-erledigt" : "termin"}
        terminId={t.id}
        kassieren={t.kassieren}
        geparkt={t.geparkt}
        geoeffnet={gleichKassieren}
      />
      <TerminHonorarnote termin={t} />
      {fehler && <Fehler text={fehlerText(fehler)} />}

      {/* Bezahlte Sitzungen bleiben, wie sie sind; sonst stimmt die Zahlung nicht mehr. */}
      {!t.bezahltAm && (
        <>
          <Trenner />
          <Etikett text="Status" />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: Spacing.two }}>
            {(["erledigt", "abgesagt", "geplant"] as const)
              .filter((s) => s !== t.status)
              .map((s) => (
                <Knopf
                  key={s}
                  text={STATUS[s] ?? s}
                  art={s === "erledigt" ? "haupt" : "zweit"}
                  deaktiviert={laeuft}
                  onPress={() => status.mutate({ id: t.id, status: s })}
                />
              ))}
          </View>
          <View style={{ flexDirection: "row", gap: Spacing.two, alignItems: "flex-start" }}>
            <Eingabe
              value={ausfall}
              onChangeText={setAusfall}
              placeholder="Ausfallhonorar €"
              accessibilityLabel="Ausfallhonorar in Euro"
              keyboardType="decimal-pad"
              style={{ flex: 1, minWidth: 0 }}
            />
            <Knopf
              text={t.status === "nicht_erschienen" ? "Ausfallhonorar ändern" : "Nicht erschienen"}
              art="zweit"
              deaktiviert={laeuft || Number.isNaN(ausfallCent)}
              onPress={() =>
                status.mutate({
                  id: t.id,
                  status: "nicht_erschienen",
                  ausfallhonorarCent: ausfallCent,
                })
              }
            />
          </View>
          {Number.isNaN(ausfallCent) && (
            <ThemedText type="small" themeColor="gefahr">
              Bitte einen Betrag wie 45 oder 45,50 eingeben.
            </ThemedText>
          )}
        </>
      )}

      {t.status === "geplant" && (
        <>
          <Trenner />
          <Etikett text="Verschieben" />
          <DatumWahl wert={datum} aendern={setDatum} />
          <UhrzeitFeld anfang={uhrzeit(t.beginn)} aendern={setZeit} />
          <Knopf
            text="Verschieben"
            art="zweit"
            deaktiviert={laeuft || !zeit}
            onPress={() => {
              if (zeit) verschieben.mutate({ id: t.id, beginn: wienZuDate(datum, zeit) });
            }}
          />
          <Trenner />
          <Knopf
            text="Termin löschen"
            art="gefahr"
            deaktiviert={laeuft}
            onPress={async () => {
              if (await bestaetigen("Diesen Termin löschen?"))
                loeschen.mutate({ id: t.id, ganzeSerie: false });
            }}
          />
          {t.serieId && (
            <Knopf
              text="Serie ab hier löschen"
              art="gefahr"
              deaktiviert={laeuft}
              onPress={async () => {
                if (
                  await bestaetigen(
                    "Diesen und alle folgenden geplanten Termine der Serie löschen?",
                  )
                )
                  loeschen.mutate({ id: t.id, ganzeSerie: true });
              }}
            />
          )}
        </>
      )}
    </>
  );
}
