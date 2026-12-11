import type { Ausgaben, Eingaben } from "@lumiva/api";
import { ZAHLUNGSART_TEXT, ZAHLUNGSARTEN } from "@lumiva/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Image } from "expo-image";
import { useState } from "react";
import { Linking, Platform, Share, View } from "react-native";
import { ThemedText } from "@/components/themed-text";
import { Fehler, Karte, Knopf, Reihe } from "@/components/ui";
import { Spacing } from "@/constants/theme";
import { euro, fehlerText } from "@/lib/format";
import { useTRPC } from "@/lib/trpc";

// Ziel wie in der API: eine Sitzung (ggf. vorher als erledigt vermerken) oder eine Honorarnote.
type OhneArt<T> = T extends unknown ? Omit<T, "zahlungsart"> : never;
type Ziel = OhneArt<Eingaben["zahlungen"]["kassieren"]>;
type Beleg = Ausgaben["zahlungen"]["kassieren"];

/**
 * „Kassieren“: fragt die Zahlungsart, bucht den Beleg in der Registrierkasse helloCash und zeigt
 * den digitalen Beleg (QR-Code zum Abfotografieren, Link zum Weitergeben). Die Karte zieht die
 * Praxis wie gewohnt am eigenen Terminal durch. Ohne eingerichtete Kasse erscheint nichts.
 * Klappt an Ort und Stelle auf, damit es auch in einem Blatt (Modal) funktioniert.
 */
export function Kassieren({
  ziel,
  betragCent,
  text,
}: {
  ziel: Ziel;
  /**
   * null: nichts (mehr) zu kassieren. Nach dem Kassieren lädt die Liste neu und meldet null;
   * der eben gebuchte Beleg bleibt trotzdem sichtbar, bis „Fertig“.
   */
  betragCent: number | null;
  /** Beschriftung, z. B. „Erledigt · kassieren 90,00 €“ gleich nach der Sitzung. */
  text?: string;
}) {
  const trpc = useTRPC();
  const qc = useQueryClient();
  // Ob eine Kasse eingerichtet ist, ändert sich nur in den Einstellungen der Web-App.
  const kasse = useQuery({ ...trpc.zahlungen.verfuegbar.queryOptions(), staleTime: 5 * 60_000 });
  const [offen, setOffen] = useState(false);
  const kassieren = useMutation(
    trpc.zahlungen.kassieren.mutationOptions({
      onSuccess: () => {
        qc.invalidateQueries(trpc.termine.pathFilter());
        qc.invalidateQueries(trpc.uebersicht.pathFilter());
        // Sitzungszahl des Patienten ändert sich nur, wenn die Sitzung dabei erledigt wird.
        if ("abschliessen" in ziel && ziel.abschliessen)
          qc.invalidateQueries(trpc.patienten.pathFilter());
        if ("honorarnoteId" in ziel) qc.invalidateQueries(trpc.honorarnoten.pathFilter());
      },
    }),
  );
  const schliessen = () => {
    setOffen(false);
    kassieren.reset();
  };

  if (kassieren.data) return <BelegAnzeige beleg={kassieren.data} fertig={schliessen} />;
  if (!kasse.data?.kasse || betragCent === null) return null;
  if (!offen)
    return (
      <Knopf
        text={text ?? `Kassieren ${euro(betragCent)}`}
        art="zweit"
        onPress={() => setOffen(true)}
      />
    );

  return (
    <Karte style={{ gap: Spacing.two }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <ThemedText type="smallBold">Kassieren</ThemedText>
        <ThemedText type="smallBold" style={{ fontVariant: ["tabular-nums"] }}>
          {euro(betragCent)}
        </ThemedText>
      </View>
      <ThemedText type="small" themeColor="textSecondary">
        Wie zahlt der Patient? Bei Karte zuerst am Terminal bezahlen lassen, dann hier die Karte
        wählen. LUMIVA bucht den Beleg in helloCash.
      </ThemedText>
      {ZAHLUNGSARTEN.map((art) => (
        <Knopf
          key={art}
          text={ZAHLUNGSART_TEXT[art]}
          deaktiviert={kassieren.isPending}
          onPress={() => kassieren.mutate({ ...ziel, zahlungsart: art })}
        />
      ))}
      {kassieren.isPending && (
        <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite">
          Beleg wird gebucht …
        </ThemedText>
      )}
      {kassieren.error && <Fehler text={fehlerText(kassieren.error)} />}
      <Knopf text="Abbrechen" art="zweit" deaktiviert={kassieren.isPending} onPress={schliessen} />
    </Karte>
  );
}

function BelegAnzeige({ beleg, fertig }: { beleg: Beleg; fertig: () => void }) {
  const link = beleg.link;
  return (
    <Karte style={{ gap: Spacing.two, alignItems: "center" }}>
      <ThemedText type="smallBold" style={{ textAlign: "center" }}>
        Bezahlt {euro(beleg.betragCent)} ({ZAHLUNGSART_TEXT[beleg.zahlungsart]})
        {beleg.belegNummer ? `, Beleg ${beleg.belegNummer}` : ""}
      </ThemedText>
      {beleg.test && (
        <ThemedText type="small" themeColor="hinweis">
          Testbeleg: zählt nicht als Umsatz.
        </ThemedText>
      )}
      {beleg.qr?.startsWith("data:image/") && (
        // Der QR-Code kommt fertig von helloCash (SVG als data-URI), auf weißem Grund zum Scannen.
        <Image
          source={{ uri: beleg.qr }}
          accessibilityLabel="QR-Code zum digitalen Beleg"
          contentFit="contain"
          style={{ width: 180, height: 180, backgroundColor: "#fff", borderRadius: 8 }}
        />
      )}
      {link && (
        <>
          <ThemedText type="small" themeColor="textSecondary" style={{ textAlign: "center" }}>
            Der Patient scannt den Code oder bekommt den Beleg als Link (13 Wochen abrufbar).
          </ThemedText>
          <Reihe>
            <Knopf
              text="Link teilen"
              art="zweit"
              onPress={() =>
                // iOS nimmt den Link als url, Android als Text; ohne Teilen (Browser) öffnen.
                Share.share(Platform.OS === "ios" ? { url: link } : { message: link }).catch(() =>
                  Linking.openURL(link),
                )
              }
            />
            <Knopf text="Beleg öffnen" art="zweit" onPress={() => Linking.openURL(link)} />
          </Reihe>
        </>
      )}
      <Knopf text="Fertig" onPress={fertig} />
    </Karte>
  );
}

/** „Kassieren“ gleich nach der Sitzung; bei laufender Sitzung vorher als erledigt vermerken. */
export function KassierenKnopf({
  terminId,
  kassieren,
}: {
  terminId: string;
  kassieren: { betragCent: number; abschliessen: boolean } | null;
}) {
  return (
    <Kassieren
      ziel={{ terminId, abschliessen: kassieren?.abschliessen }}
      betragCent={kassieren?.betragCent ?? null}
      text={
        kassieren
          ? `${kassieren.abschliessen ? "Erledigt · kassieren" : "Kassieren"} ${euro(kassieren.betragCent)}`
          : undefined
      }
    />
  );
}
