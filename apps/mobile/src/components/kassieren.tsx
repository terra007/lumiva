import type { Ausgaben, Eingaben } from "@lumiva/api";
import { ZAHLUNGSART_TEXT, type Zahlungsart } from "@lumiva/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Image } from "expo-image";
import { useState } from "react";
import { Linking, Platform, Share, View } from "react-native";
import { ThemedText } from "@/components/themed-text";
import { Eingabe, Fehler, Karte, Knopf, Reihe } from "@/components/ui";
import { Spacing } from "@/constants/theme";
import { centAus, euro, fehlerText } from "@/lib/format";
import { useTRPC } from "@/lib/trpc";

// Ziel wie in der API: eine Sitzung (ggf. vorher als erledigt vermerken) oder eine Honorarnote.
type OhneArt<T> = T extends unknown ? Omit<T, "zahlungsart"> : never;
type Ziel = OhneArt<Eingaben["zahlungen"]["kassieren"]>;
type Beleg = Pick<Ausgaben["zahlungen"]["kassieren"], "betragCent" | "belegNummer"> &
  Partial<Pick<Ausgaben["zahlungen"]["kassieren"], "link" | "qr" | "test">> & {
    zahlungsart: string;
  };

/** Seite der Kasse; öffnet die helloCash-App, wenn sie installiert ist. */
const HELLOCASH_URL = "https://myhellocash.com/";

/**
 * „Kassieren“ mit der Registrierkasse helloCash, wie in der Web-App:
 * - Karte · Tap to Pay: Mit Mollie erscheint der Betrag gleich in der Mollie-App; ist bezahlt,
 *   bucht LUMIVA den Beleg in helloCash. Ohne Mollie parkt LUMIVA den Beleg in helloCash, kassiert
 *   wird in der helloCash-App unter „Geparkt“. LUMIVA erkennt beides von selbst.
 * - Bar: Beleg wird gleich gebucht, mit digitalem Beleg (QR-Code, Link).
 * - Später bezahlen (gleich nach „Sitzung beendet“): Die Sitzung bleibt offen.
 * Ohne eingerichtete Kasse erscheint nichts. Klappt an Ort und Stelle auf, damit es auch in
 * einem Blatt (Modal) funktioniert.
 */
export function Kassieren({
  ziel,
  betragCent,
  text,
  geparkt = null,
  geoeffnet = false,
}: {
  ziel: Ziel;
  /**
   * null: nichts (mehr) zu kassieren. Nach dem Kassieren lädt die Liste neu und meldet null;
   * der eben gebuchte Beleg bleibt trotzdem sichtbar, bis „Fertig“.
   */
  betragCent: number | null;
  /** Beschriftung, z. B. „Sitzung beendet · kassieren 90,00 €“ gleich nach der Sitzung. */
  text?: string;
  /** Liegt der Beleg schon geparkt in helloCash, geht es dort weiter. */
  geparkt?: string | null;
  /** Gleich aufgeklappt (nach „Sitzung beendet“), mit „Später bezahlen“. Gilt beim ersten Anzeigen. */
  geoeffnet?: boolean;
}) {
  const trpc = useTRPC();
  const qc = useQueryClient();
  // Ob eine Kasse eingerichtet ist, ändert sich nur in den Einstellungen der Web-App.
  const kasse = useQuery({ ...trpc.zahlungen.verfuegbar.queryOptions(), staleTime: 5 * 60_000 });
  const [offen, setOffen] = useState(geoeffnet);
  const [parkId, setParkId] = useState<string | null>(null);
  // Eine Sitzung kassiert den Preis der Sitzungsart, der sich hier noch ändern lässt; eine
  // Honorarnote immer ihren offenen Rest (unveränderlich).
  const sitzung = "terminId" in ziel;
  const [eingabe, setEingabe] = useState(() =>
    betragCent === null ? "" : (betragCent / 100).toFixed(2).replace(".", ","),
  );
  const neuLaden = () => {
    qc.invalidateQueries(trpc.termine.pathFilter());
    qc.invalidateQueries(trpc.uebersicht.pathFilter());
    // Sitzungszahl des Patienten ändert sich nur, wenn die Sitzung dabei erledigt wird.
    if ("abschliessen" in ziel && ziel.abschliessen)
      qc.invalidateQueries(trpc.patienten.pathFilter());
    if ("honorarnoteId" in ziel) qc.invalidateQueries(trpc.honorarnoten.pathFilter());
  };
  const kassieren = useMutation(trpc.zahlungen.kassieren.mutationOptions({ onSuccess: neuLaden }));
  const parken = useMutation(
    trpc.zahlungen.parken.mutationOptions({ onSuccess: (z) => setParkId(z.zahlungId) }),
  );
  const zurueckziehen = useMutation(
    trpc.zahlungen.parkZurueckziehen.mutationOptions({
      onSuccess: () => qc.invalidateQueries(trpc.zahlungen.geparkt.pathFilter()),
    }),
  );
  const zahlungId = parkId ?? (offen ? geparkt : null);
  // Solange der Beleg geparkt ist, alle paar Sekunden nachsehen, ob er in der App kassiert wurde.
  const stand = useQuery({
    ...trpc.zahlungen.geparkt.queryOptions({ zahlungId: zahlungId ?? "" }),
    enabled: zahlungId !== null && !kassieren.data,
    // Offen oder bei Mollie bezahlt, aber Beleg in helloCash fehlt noch: weiter nachsehen.
    refetchInterval: (q) =>
      q.state.data?.status === "offen" || q.state.data?.status === "belegFehlt" ? 4000 : false,
  });
  const standDaten = stand.data;
  const schliessen = () => {
    // Auch nach dem Kassieren in der helloCash-App: Listen zeigen dann „Bezahlt“.
    neuLaden();
    setOffen(false);
    setParkId(null);
    kassieren.reset();
    parken.reset();
  };

  if (kassieren.data) return <BelegAnzeige beleg={kassieren.data} fertig={schliessen} />;
  if (zahlungId && standDaten?.status === "bezahlt")
    return <BelegAnzeige beleg={standDaten} fertig={schliessen} />;
  if (!kasse.data?.kasse || betragCent === null) return null;
  if (!offen)
    return (
      <Knopf
        text={text ?? (geparkt ? "Kartenzahlung offen" : `Kassieren ${euro(betragCent)}`)}
        art="zweit"
        onPress={() => setOffen(true)}
      />
    );
  const laeuft = kassieren.isPending || parken.isPending || zurueckziehen.isPending;
  const fehler = kassieren.error ?? parken.error ?? zurueckziehen.error ?? stand.error;
  const gewaehlt = sitzung ? centAus(eingabe) : betragCent;
  const gueltig = gewaehlt !== null && Number.isFinite(gewaehlt) && gewaehlt > 0;
  const betrag = gueltig ? gewaehlt : betragCent;
  const zielMitBetrag: Ziel =
    sitzung && betrag !== betragCent ? { ...ziel, betragCent: betrag } : ziel;
  const bar = () => kassieren.mutate({ ...zielMitBetrag, zahlungsart: "Bar" });

  const weg = parken.data?.art ?? standDaten?.art;
  if (zahlungId && standDaten?.status !== "verworfen" && weg === "mollie")
    return (
      <Karte style={{ gap: Spacing.two }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <ThemedText type="smallBold">Karte · Tap to Pay</ThemedText>
          <ThemedText type="smallBold" style={{ fontVariant: ["tabular-nums"] }}>
            {euro(betrag)}
          </ThemedText>
        </View>
        <ThemedText type="small">
          Der Betrag ist in der Mollie-App
          {parken.data && parken.data.name !== "Tap to Pay" ? ` auf „${parken.data.name}“` : ""}.
          Karte oder Handy des Patienten hinten ans Handy halten lassen.
        </ThemedText>
        {parken.data?.testLink && (
          <Knopf
            text="Testzahlung: Ergebnis festlegen"
            art="zweit"
            onPress={() => Linking.openURL(parken.data?.testLink ?? "")}
          />
        )}
        {standDaten?.status === "belegFehlt" ? (
          <ThemedText type="small" themeColor="hinweis">
            {standDaten.meldung}
          </ThemedText>
        ) : (
          <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite">
            Warte auf die Zahlung …
          </ThemedText>
        )}
        {fehler && <Fehler text={fehlerText(fehler)} />}
        {standDaten?.status !== "belegFehlt" && (
          <Reihe>
            <Knopf text="Doch bar bezahlt" art="zweit" deaktiviert={laeuft} onPress={bar} />
            <Knopf
              text="Kartenzahlung abbrechen"
              art="zweit"
              deaktiviert={laeuft}
              onPress={() => zurueckziehen.mutate({ zahlungId })}
            />
          </Reihe>
        )}
        <Knopf text="Später nachsehen" art="zweit" onPress={schliessen} />
      </Karte>
    );

  if (zahlungId && !weg && !fehler)
    return (
      <Karte>
        <ThemedText type="small" themeColor="textSecondary">
          Einen Moment …
        </ThemedText>
      </Karte>
    );

  if (zahlungId && standDaten?.status !== "verworfen" && weg === "geparkt")
    return (
      <Karte style={{ gap: Spacing.two }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <ThemedText type="smallBold">Karte · Tap to Pay</ThemedText>
          <ThemedText type="smallBold" style={{ fontVariant: ["tabular-nums"] }}>
            {euro(betrag)}
          </ThemedText>
        </View>
        <ThemedText type="small">
          1. helloCash-App öffnen, unter „Geparkt“{" "}
          {parken.data ? `„${parken.data.name}“` : "den Beleg"} wählen.
        </ThemedText>
        <ThemedText type="small">
          2. Mit Karte (Tap to Pay) kassieren und das Handy hinhalten lassen.
        </ThemedText>
        <Knopf text="helloCash öffnen" onPress={() => Linking.openURL(HELLOCASH_URL)} />
        {standDaten?.status === "unklar" ? (
          <ThemedText type="small" themeColor="hinweis">
            Der Beleg ist in helloCash nicht mehr geparkt, aber auch nicht als kassiert zu finden.
            Bitte in helloCash nachsehen. Wurde er verworfen, hier zurückziehen.
          </ThemedText>
        ) : (
          <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite">
            Warte auf die Zahlung in helloCash …
          </ThemedText>
        )}
        {fehler && <Fehler text={fehlerText(fehler)} />}
        <Reihe>
          <Knopf text="Doch bar bezahlt" art="zweit" deaktiviert={laeuft} onPress={bar} />
          <Knopf
            text="Beleg zurückziehen"
            art="zweit"
            deaktiviert={laeuft}
            onPress={() => zurueckziehen.mutate({ zahlungId })}
          />
        </Reihe>
        <Knopf text="Später nachsehen" art="zweit" onPress={schliessen} />
      </Karte>
    );

  return (
    <Karte style={{ gap: Spacing.two }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <ThemedText type="smallBold">Wie wird bezahlt?</ThemedText>
        <ThemedText type="smallBold" style={{ fontVariant: ["tabular-nums"] }}>
          {euro(betrag)}
        </ThemedText>
      </View>
      {sitzung && (
        <View style={{ gap: Spacing.one }}>
          <Eingabe
            value={eingabe}
            onChangeText={setEingabe}
            accessibilityLabel="Betrag in Euro"
            keyboardType="decimal-pad"
          />
          <ThemedText type="small" themeColor={gueltig ? "textSecondary" : "hinweis"}>
            {!gueltig
              ? "Bitte einen Betrag wie 90 oder 75,50 eingeben."
              : betrag !== betragCent
                ? `Statt ${euro(betragCent)} laut Sitzungsart; gilt auch für die Honorarnote.`
                : "Preis laut Sitzungsart, hier änderbar."}
          </ThemedText>
        </View>
      )}
      {standDaten?.status === "verworfen" && (
        <ThemedText type="small" themeColor="textSecondary">
          {standDaten.art === "mollie"
            ? "Die Kartenzahlung wurde abgebrochen oder abgelehnt."
            : "Der Beleg wurde in helloCash verworfen."}
        </ThemedText>
      )}
      <Knopf
        text="Karte · Tap to Pay"
        deaktiviert={laeuft || !gueltig}
        onPress={() => parken.mutate(zielMitBetrag)}
      />
      <Knopf text="Bar" deaktiviert={laeuft || !gueltig} onPress={bar} />
      {laeuft && (
        <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite">
          Einen Moment …
        </ThemedText>
      )}
      {fehler && <Fehler text={fehlerText(fehler)} />}
      <Knopf
        text={geoeffnet ? "Später bezahlen" : "Abbrechen"}
        art="zweit"
        deaktiviert={laeuft}
        onPress={schliessen}
      />
    </Karte>
  );
}

function BelegAnzeige({ beleg, fertig }: { beleg: Beleg; fertig: () => void }) {
  const link = beleg.link;
  return (
    <Karte style={{ gap: Spacing.two, alignItems: "center" }}>
      <ThemedText type="smallBold" style={{ textAlign: "center" }}>
        Bezahlt {euro(beleg.betragCent)} (
        {ZAHLUNGSART_TEXT[beleg.zahlungsart as Zahlungsart] ?? beleg.zahlungsart})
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
  geparkt = null,
  geoeffnet = false,
}: {
  terminId: string;
  kassieren: { betragCent: number; abschliessen: boolean } | null;
  geparkt?: string | null;
  /** Gleich nach „Sitzung beendet“ aufklappen, mit „Später bezahlen“. */
  geoeffnet?: boolean;
}) {
  return (
    <Kassieren
      ziel={{ terminId, abschliessen: kassieren?.abschliessen }}
      betragCent={kassieren?.betragCent ?? null}
      geparkt={geparkt}
      geoeffnet={geoeffnet}
      text={
        geparkt
          ? "Kartenzahlung offen"
          : kassieren
            ? `${kassieren.abschliessen ? "Sitzung beendet · kassieren" : "Kassieren"} ${euro(kassieren.betragCent)}`
            : undefined
      }
    />
  );
}
