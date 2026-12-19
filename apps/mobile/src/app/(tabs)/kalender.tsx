import type { Ausgaben } from "@lumiva/api";
import {
  ABWESENHEIT_ARTEN,
  monatsName,
  tageAddieren,
  wienDatum,
  wienZuDate,
  wochenBeginn,
} from "@lumiva/domain";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { NeuerTermin, type Vorschlag } from "@/components/neuer-termin";
import { TerminBlatt } from "@/components/termin-blatt";
import { ThemedText } from "@/components/themed-text";
import {
  abzeichenFarben,
  Chips,
  Fehler,
  Haekchen,
  Karte,
  Knopf,
  Laden,
  Seite,
  SymbolKnopf,
  Zeichen,
} from "@/components/ui";
import { Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import {
  fehlerText,
  formatDatum,
  formatDatumLang,
  uhrzeit,
  WOCHENTAGE_LANG,
  wochentag,
} from "@/lib/format";
import type { Termin } from "@/lib/termine";
import { useTRPC } from "@/lib/trpc";

type Frei = Ausgaben["abwesenheiten"]["zeitraum"];
type Ansicht = "tag" | "woche";

// Raster der Tagesansicht, wie in der Web-App: 7 bis 21 Uhr.
const START = 7;
const ENDE = 21;
const PX_PRO_STUNDE = 64;
const STUNDEN = Array.from({ length: ENDE - START }, (_, i) => START + i);
const HALBSTUNDEN = STUNDEN.flatMap((h) => {
  const hh = String(h).padStart(2, "0");
  return [`${hh}:00`, `${hh}:30`];
});

/** Minuten seit Mitternacht (Wiener Zeit). */
function minuten(d: Date): number {
  const [h, m] = uhrzeit(d).split(":").map(Number) as [number, number];
  return h * 60 + m;
}

export default function Kalender() {
  const trpc = useTRPC();
  // „zeit“ macht jeden Aufruf aus der Patientenakte eindeutig, auch für denselben Patienten.
  const { patient, zeit } = useLocalSearchParams<{ patient?: string; zeit?: string }>();
  const heute = wienDatum(new Date());
  const [ansicht, setAnsicht] = useState<Ansicht>("tag");
  const [tag, setTag] = useState(heute);
  const [gewaehltId, setGewaehltId] = useState<string | null>(null);
  const [neu, setNeu] = useState<Vorschlag | null>(null);
  const [bestaetigt, setBestaetigt] = useState<string | null>(null);
  const verbergen = useCallback(() => setBestaetigt(null), []);
  const woche = wochenBeginn(tag);
  const tage = Array.from({ length: 7 }, (_, i) => tageAddieren(woche, i));

  // Immer die ganze Woche laden: Der Wechsel zwischen Tag und Woche braucht dann keine Anfrage.
  const termine = useQuery(
    trpc.termine.zeitraum.queryOptions({
      von: wienZuDate(woche, "00:00"),
      bis: wienZuDate(tageAddieren(woche, 7), "00:00"),
    }),
  );
  const frei = useQuery(
    trpc.abwesenheiten.zeitraum.queryOptions({ von: woche, bis: tageAddieren(woche, 6) }),
  );

  // Aus der Patientenakte: „Termin vereinbaren“ öffnet das Formular mit diesem Patienten.
  const [letzteZeit, setLetzteZeit] = useState<string>();
  if (zeit !== letzteZeit) {
    setLetzteZeit(zeit);
    if (patient) setNeu({ datum: heute, uhrzeit: "09:00", patientId: patient });
  }

  const liste = termine.data ?? [];
  // Einmal nach Tagen ordnen statt je Tag die ganze Woche zu filtern.
  const nachTag = new Map<string, Termin[]>();
  for (const t of liste) {
    const d = wienDatum(t.beginn);
    nachTag.set(d, [...(nachTag.get(d) ?? []), t]);
  }
  const amTag = (d: string) => nachTag.get(d) ?? [];
  const gewaehlt = liste.find((t) => t.id === gewaehltId);
  const schritt = ansicht === "tag" ? 1 : 7;

  return (
    <Seite
      titel="Kalender"
      untertitel={
        ansicht === "tag"
          ? formatDatumLang(wienZuDate(tag, "12:00"))
          : `${monatsName(tageAddieren(woche, 3))} · ${formatDatum(woche)} – ${formatDatum(tageAddieren(woche, 6))}`
      }
      neuLaden={() => {
        termine.refetch();
        frei.refetch();
      }}
      laedt={termine.isRefetching}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: Spacing.two }}>
        <SymbolKnopf
          zeichen="links"
          beschriftung={ansicht === "tag" ? "Voriger Tag" : "Vorige Woche"}
          onPress={() => setTag(tageAddieren(tag, -schritt))}
        />
        <Knopf text="Heute" art="zweit" onPress={() => setTag(heute)} />
        <SymbolKnopf
          zeichen="rechts"
          beschriftung={ansicht === "tag" ? "Nächster Tag" : "Nächste Woche"}
          onPress={() => setTag(tageAddieren(tag, schritt))}
        />
        <View style={{ flex: 1 }} />
        <Chips
          beschriftung="Ansicht"
          optionen={[
            { wert: "tag", text: "Tag" },
            { wert: "woche", text: "Woche" },
          ]}
          wert={ansicht}
          aendern={setAnsicht}
        />
      </View>
      <Knopf text="Neuer Termin" onPress={() => setNeu({ datum: tag, uhrzeit: "09:00" })} />

      {termine.isPending ? (
        <Laden />
      ) : termine.error ? (
        <Fehler text={fehlerText(termine.error)} />
      ) : ansicht === "tag" ? (
        <TagAnsicht
          tag={tag}
          heute={heute}
          termine={amTag(tag)}
          frei={frei.data}
          waehlen={setGewaehltId}
          neu={(zeit) => setNeu({ datum: tag, uhrzeit: zeit })}
        />
      ) : (
        tage.map((d) => (
          <WochenTag
            key={d}
            tag={d}
            heute={heute}
            termine={amTag(d)}
            frei={frei.data}
            waehlen={setGewaehltId}
            oeffnen={() => {
              setTag(d);
              setAnsicht("tag");
            }}
            neu={() => setNeu({ datum: d, uhrzeit: "09:00" })}
          />
        ))
      )}

      <TerminBlatt termin={gewaehlt} schliessen={() => setGewaehltId(null)} />
      <NeuerTermin
        vorschlag={neu}
        schliessen={(angelegtAm) => {
          setNeu(null);
          if (angelegtAm) {
            setTag(angelegtAm);
            setBestaetigt("Termin angelegt");
          }
        }}
      />
      <Haekchen text={bestaetigt} weg={verbergen} />
    </Seite>
  );
}

/** Feiertag und Abwesenheiten an einem Tag, z. B. „Christtag“ oder „Urlaub“. */
function TagesHinweise({ tag, frei }: { tag: string; frei: Frei | undefined }) {
  if (!frei) return null;
  const feiertag = frei.feiertage.find((f) => f.datum === tag);
  const abwesend = frei.abwesenheiten.filter((a) => a.von <= tag && a.bis >= tag);
  return (
    <>
      {feiertag && (
        <ThemedText type="small" themeColor="gefahr">
          {feiertag.name}
        </ThemedText>
      )}
      {abwesend.map((a) => (
        <ThemedText key={a.id} type="small" themeColor="hinweis">
          {a.eigene ? ABWESENHEIT_ARTEN[a.art] : `Abwesend: ${a.name}`}
        </ThemedText>
      ))}
    </>
  );
}

function TagAnsicht({
  tag,
  heute,
  termine,
  frei,
  waehlen,
  neu,
}: {
  tag: string;
  heute: string;
  termine: Termin[];
  frei: Frei | undefined;
  waehlen: (id: string) => void;
  neu: (uhrzeit: string) => void;
}) {
  const theme = useTheme();
  const hoehe = (ENDE - START) * PX_PRO_STUNDE;
  // Termine außerhalb des Rasters stehen als Liste darüber, mit ihrer echten Uhrzeit.
  const imRaster = (t: Termin) => {
    const m = minuten(t.beginn);
    return m >= START * 60 && m < ENDE * 60;
  };
  const ausserhalb = termine.filter((t) => !imRaster(t));
  const spalten = spaltenFuer(termine.filter(imRaster));
  return (
    <>
      <TagesHinweise tag={tag} frei={frei} />
      {ausserhalb.map((t) => (
        <TerminZeile key={t.id} termin={t} waehlen={waehlen} />
      ))}
      {termine.length === 0 && (
        <ThemedText type="small" themeColor="textSecondary">
          Keine Termine. Tippe auf eine Uhrzeit, um einen anzulegen.
        </ThemedText>
      )}
      <Karte style={{ padding: 0, flexDirection: "row", overflow: "hidden" }}>
        <View style={{ width: 52, height: hoehe }}>
          {STUNDEN.slice(1).map((stunde) => (
            <ThemedText
              key={stunde}
              type="small"
              themeColor="textSecondary"
              style={{
                position: "absolute",
                right: 8,
                top: (stunde - START) * PX_PRO_STUNDE - 8,
                fontSize: 11,
                lineHeight: 16,
                fontVariant: ["tabular-nums"],
              }}
            >
              {String(stunde).padStart(2, "0")}:00
            </ThemedText>
          ))}
        </View>
        <View
          style={{
            flex: 1,
            height: hoehe,
            borderLeftWidth: 1,
            borderColor: theme.backgroundSelected,
          }}
        >
          {STUNDEN.map((stunde) => (
            <View
              key={stunde}
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                top: (stunde - START) * PX_PRO_STUNDE,
                height: 1,
                backgroundColor: theme.backgroundSelected,
              }}
            />
          ))}
          {/* Freie Halbstunden: Tippen schlägt dort einen neuen Termin vor. Termine liegen darüber. */}
          {HALBSTUNDEN.map((zeit, i) => (
            <Pressable
              key={zeit}
              accessibilityRole="button"
              accessibilityLabel={`Neuer Termin um ${zeit}`}
              onPress={() => neu(zeit)}
              style={({ pressed }) => ({
                position: "absolute",
                left: 0,
                right: 0,
                top: (i * PX_PRO_STUNDE) / 2,
                height: PX_PRO_STUNDE / 2,
                backgroundColor: pressed ? theme.akzentFlaeche : "transparent",
              })}
            />
          ))}
          {tag === heute && <JetztLinie />}
          {spalten.map(({ termin: t, spalte, anzahl }) => {
            const beginn = minuten(t.beginn) - START * 60;
            const dauer = (t.ende.getTime() - t.beginn.getTime()) / 60_000;
            const top = (beginn / 60) * PX_PRO_STUNDE;
            const h = Math.min(Math.max(24, (dauer / 60) * PX_PRO_STUNDE - 2), hoehe - top);
            const stil = terminStil(theme, t.status);
            return (
              <Pressable
                key={t.id}
                accessibilityRole="button"
                accessibilityLabel={`${uhrzeit(t.beginn)} bis ${uhrzeit(t.ende)}, ${t.patientName}`}
                onPress={() => waehlen(t.id)}
                style={({ pressed }) => ({
                  position: "absolute",
                  left: `${(spalte / anzahl) * 100}%`,
                  width: `${100 / anzahl}%`,
                  borderRightWidth: 4,
                  borderRightColor: "transparent",
                  top,
                  height: h,
                  zIndex: 1,
                  ...stil.kasten(pressed),
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  overflow: "hidden",
                })}
              >
                <ThemedText type="smallBold" numberOfLines={1} style={stil.name}>
                  {uhrzeit(t.beginn)} {t.patientName}
                </ThemedText>
                {h >= 48 && (
                  <ThemedText type="small" numberOfLines={1} style={{ color: stil.farbe }}>
                    {t.sitzungsart}
                  </ThemedText>
                )}
              </Pressable>
            );
          })}
        </View>
      </Karte>
    </>
  );
}

function WochenTag({
  tag,
  heute,
  termine,
  frei,
  waehlen,
  oeffnen,
  neu,
}: {
  tag: string;
  heute: string;
  termine: Termin[];
  frei: Frei | undefined;
  waehlen: (id: string) => void;
  oeffnen: () => void;
  neu: () => void;
}) {
  const theme = useTheme();
  const istHeute = tag === heute;
  const wt = wochentag(tag);
  return (
    <Karte>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${WOCHENTAGE_LANG[wt]}, ${formatDatum(tag)} als Tag zeigen`}
          onPress={oeffnen}
          style={({ pressed }) => ({
            flex: 1,
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <View
            style={{
              width: 36,
              height: 36,
              borderRadius: 18,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: istHeute ? theme.text : theme.backgroundElement,
            }}
          >
            <ThemedText
              type="smallBold"
              style={{ color: istHeute ? theme.background : theme.text }}
            >
              {Number(tag.slice(8, 10))}
            </ThemedText>
          </View>
          <View style={{ flex: 1 }}>
            <ThemedText type="smallBold">
              {WOCHENTAGE_LANG[wt]}
              {istHeute ? " · heute" : ""}
            </ThemedText>
            <TagesHinweise tag={tag} frei={frei} />
          </View>
        </Pressable>
        <SymbolKnopf
          zeichen="plus"
          beschriftung={`Neuer Termin am ${formatDatum(tag)}`}
          onPress={neu}
        />
      </View>
      {termine.map((t) => (
        <TerminZeile key={t.id} termin={t} waehlen={waehlen} />
      ))}
    </Karte>
  );
}

/** Termin als Zeile: Uhrzeit und Name, z. B. in der Woche. */
function TerminZeile({ termin: t, waehlen }: { termin: Termin; waehlen: (id: string) => void }) {
  const stil = terminStil(useTheme(), t.status);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => waehlen(t.id)}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingHorizontal: 12,
        paddingVertical: 8,
        ...stil.kasten(pressed),
      })}
    >
      <ThemedText type="smallBold" style={{ color: stil.farbe, fontVariant: ["tabular-nums"] }}>
        {uhrzeit(t.beginn)}–{uhrzeit(t.ende)}
      </ThemedText>
      <ThemedText type="small" numberOfLines={1} style={[stil.name, { flex: 1 }]}>
        {t.patientName}
      </ThemedText>
      <Zeichen name="rechts" farbe={stil.schrift} groesse={14} />
    </Pressable>
  );
}

/** Farben und Kasten eines Termins nach Stand; abgesagte blass und durchgestrichen. */
function terminStil(theme: ReturnType<typeof useTheme>, status: string) {
  const [flaeche, schrift] = abzeichenFarben(status);
  const abgesagt = status === "abgesagt";
  return {
    schrift,
    farbe: theme[schrift],
    name: {
      color: theme[schrift],
      textDecorationLine: abgesagt ? ("line-through" as const) : ("none" as const),
    },
    kasten: (pressed: boolean) => ({
      borderRadius: 8,
      borderLeftWidth: 3,
      borderColor: theme[schrift],
      backgroundColor: theme[flaeche],
      opacity: pressed ? 0.7 : abgesagt ? 0.6 : 1,
    }),
  };
}

/** Rote Linie für „jetzt“; läuft jede Minute weiter, nur sie zeichnet sich neu. */
function JetztLinie() {
  const theme = useTheme();
  const [jetzt, setJetzt] = useState(() => new Date());
  useEffect(() => {
    const takt = setInterval(() => setJetzt(new Date()), 60_000);
    return () => clearInterval(takt);
  }, []);
  const m = minuten(jetzt) - START * 60;
  if (m < 0 || m >= (ENDE - START) * 60) return null;
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        top: (m / 60) * PX_PRO_STUNDE,
        height: 2,
        backgroundColor: theme.gefahr,
        zIndex: 2,
      }}
    />
  );
}

/** Überlappende Termine nebeneinander: Spalte und Anzahl Spalten der Gruppe. */
function spaltenFuer(termine: Termin[]) {
  const sortiert = [...termine].sort((a, b) => a.beginn.getTime() - b.beginn.getTime());
  const ergebnis: { termin: Termin; spalte: number; anzahl: number }[] = [];
  let gruppe: typeof ergebnis = [];
  let gruppenEnde = 0;
  const abschliessen = () => {
    const anzahl = Math.max(1, ...gruppe.map((g) => g.spalte + 1));
    for (const g of gruppe) ergebnis.push({ ...g, anzahl });
    gruppe = [];
  };
  for (const t of sortiert) {
    if (gruppe.length > 0 && t.beginn.getTime() >= gruppenEnde) abschliessen();
    // Erste Spalte, deren letzter Termin schon vorbei ist.
    const belegt = new Set(
      gruppe.filter((g) => g.termin.ende.getTime() > t.beginn.getTime()).map((g) => g.spalte),
    );
    let spalte = 0;
    while (belegt.has(spalte)) spalte++;
    gruppe.push({ termin: t, spalte, anzahl: 1 });
    gruppenEnde = Math.max(gruppenEnde, t.ende.getTime());
  }
  abschliessen();
  return ergebnis;
}
