import { SymbolView } from "expo-symbols";
import { type ComponentProps, type ReactNode, useEffect } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput,
  type TextInputProps,
  View,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { MaxContentWidth, Spacing, type ThemeColor } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { ThemedText } from "./themed-text";

/** Symbole: SF Symbols auf iOS, Material Symbols auf Android und im Web. */
const ZEICHEN = {
  heute: { ios: "sun.max", android: "today", web: "today" },
  patienten: { ios: "person.2", android: "group", web: "group" },
  aufgaben: { ios: "checklist", android: "checklist", web: "checklist" },
  mehr: { ios: "ellipsis", android: "more_horiz", web: "more_horiz" },
  rechts: { ios: "chevron.right", android: "chevron_right", web: "chevron_right" },
  links: { ios: "chevron.left", android: "chevron_left", web: "chevron_left" },
  schliessen: { ios: "xmark", android: "close", web: "close" },
  haken: { ios: "checkmark", android: "check", web: "check" },
  plus: { ios: "plus", android: "add", web: "add" },
  telefon: { ios: "phone", android: "call", web: "call" },
  hinweis: { ios: "exclamationmark.triangle", android: "warning", web: "warning" },
  kalender: { ios: "calendar", android: "event", web: "event" },
  abmelden: {
    ios: "rectangle.portrait.and.arrow.right",
    android: "logout",
    web: "logout",
  },
} as const satisfies Record<string, ComponentProps<typeof SymbolView>["name"]>;

export type ZeichenName = keyof typeof ZEICHEN;

export function Zeichen({
  name,
  farbe = "text",
  groesse = 20,
}: {
  name: ZeichenName;
  farbe?: ThemeColor;
  groesse?: number;
}) {
  const theme = useTheme();
  return <SymbolView name={ZEICHEN[name]} size={groesse} tintColor={theme[farbe]} />;
}

export function Seite({
  titel,
  untertitel,
  kopf,
  children,
  neuLaden,
  laedt = false,
}: {
  titel: string;
  untertitel?: string;
  /** Eigener Kopf statt Titel und Untertitel, z. B. die Marke auf der Anmeldung. */
  kopf?: ReactNode;
  children: ReactNode;
  neuLaden?: () => void;
  laedt?: boolean;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={[styles.seite, { paddingTop: insets.top + Spacing.four }]}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        neuLaden ? <RefreshControl refreshing={laedt} onRefresh={neuLaden} /> : undefined
      }
    >
      <View style={styles.inhalt}>
        {kopf ?? (
          <View style={{ gap: Spacing.half }}>
            {untertitel && (
              <ThemedText type="small" themeColor="textSecondary">
                {untertitel}
              </ThemedText>
            )}
            <ThemedText type="title" accessibilityRole="header">
              {titel}
            </ThemedText>
          </View>
        )}
        {children}
      </View>
    </ScrollView>
  );
}

export function Karte({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const theme = useTheme();
  return (
    <View
      style={[
        styles.karte,
        { backgroundColor: theme.flaeche, borderColor: theme.backgroundSelected },
        style,
      ]}
    >
      {children}
    </View>
  );
}

/** Dünne Linie zwischen Zeilen einer Karte. */
export function Trenner() {
  const theme = useTheme();
  return (
    <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: theme.backgroundSelected }} />
  );
}

export function Knopf({
  text,
  onPress,
  art = "haupt",
  deaktiviert = false,
}: {
  text: string;
  onPress: () => void;
  art?: "haupt" | "zweit" | "gefahr";
  deaktiviert?: boolean;
}) {
  const theme = useTheme();
  const haupt = art === "haupt";
  const schrift = haupt ? theme.background : art === "gefahr" ? theme.gefahr : theme.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: deaktiviert }}
      onPress={onPress}
      disabled={deaktiviert}
      style={({ pressed }) => [
        styles.knopf,
        haupt
          ? { backgroundColor: theme.text }
          : {
              borderWidth: 1,
              borderColor: theme.backgroundSelected,
              backgroundColor: theme.flaeche,
            },
        deaktiviert && { opacity: 0.45 },
        pressed && { opacity: 0.7 },
      ]}
    >
      <ThemedText type="smallBold" style={{ color: schrift }}>
        {text}
      </ThemedText>
    </Pressable>
  );
}

/** Eingabefeld im Stil der App. */
export function Eingabe({ style, ...rest }: TextInputProps) {
  const theme = useTheme();
  return (
    <TextInput
      placeholderTextColor={theme.textSecondary}
      style={[
        styles.eingabe,
        {
          borderColor: theme.backgroundSelected,
          color: theme.text,
          backgroundColor: theme.flaeche,
        },
        style,
      ]}
      {...rest}
    />
  );
}

const ABZEICHEN = {
  geplant: ["geplantFlaeche", "geplantText"],
  erledigt: ["erledigtFlaeche", "erledigtText"],
  abgesagt: ["ausgefallenFlaeche", "ausgefallenText"],
  nicht_erschienen: ["hinweisFlaeche", "hinweis"],
  hinweis: ["hinweisFlaeche", "hinweis"],
  gefahr: ["gefahrFlaeche", "gefahr"],
  akzent: ["akzentFlaeche", "akzentText"],
} as const satisfies Record<string, readonly [ThemeColor, ThemeColor]>;

export type AbzeichenArt = keyof typeof ABZEICHEN;

/** Grund und Schrift für einen Stand, z. B. eines Termins; Unbekanntes wie „geplant“. */
export function abzeichenFarben(art: string): readonly [ThemeColor, ThemeColor] {
  return ABZEICHEN[art as AbzeichenArt] ?? ABZEICHEN.geplant;
}

/** Kleines farbiges Etikett, z. B. für den Stand eines Termins oder einen Hinweis. */
export function Abzeichen({ text, art }: { text: string; art: AbzeichenArt | (string & {}) }) {
  const theme = useTheme();
  const [flaeche, schrift] = abzeichenFarben(art);
  return (
    <View style={[styles.abzeichen, { backgroundColor: theme[flaeche] }]}>
      <ThemedText
        type="small"
        style={{ color: theme[schrift], fontSize: 12, lineHeight: 16, fontWeight: "600" }}
      >
        {text}
      </ThemedText>
    </View>
  );
}

/** Platzhalter für eine leere Liste. */
export function Leer({ zeichen, text }: { zeichen: ZeichenName; text: string }) {
  const theme = useTheme();
  return (
    <View style={[styles.leer, { borderColor: theme.backgroundSelected }]}>
      <Zeichen name={zeichen} farbe="textSecondary" groesse={28} />
      <ThemedText type="small" themeColor="textSecondary" style={{ textAlign: "center" }}>
        {text}
      </ThemedText>
    </View>
  );
}

export function Laden() {
  return (
    <View style={{ padding: Spacing.five, alignItems: "center" }}>
      <ActivityIndicator />
    </View>
  );
}

export function Fehler({ text }: { text: string }) {
  const theme = useTheme();
  return (
    <View
      accessibilityRole="alert"
      style={{ backgroundColor: theme.gefahrFlaeche, borderRadius: 10, padding: Spacing.two + 2 }}
    >
      <ThemedText themeColor="gefahr" type="small">
        {text}
      </ThemedText>
    </View>
  );
}

/** Überschrift über einem Feld oder Abschnitt. */
export function Etikett({ text }: { text: string }) {
  return (
    <ThemedText type="label" themeColor="textSecondary">
      {text}
    </ThemedText>
  );
}

/** Knöpfe nebeneinander, bei Platzmangel umgebrochen. */
export function Reihe({ children }: { children: ReactNode }) {
  return <View style={styles.chips}>{children}</View>;
}

/** Auswahl als Reihe von Chips, z. B. Sitzungsart oder Wiederholung. */
export function Chips<T extends string>({
  optionen,
  wert,
  aendern,
  beschriftung,
}: {
  optionen: readonly { wert: T; text: string }[];
  wert: T | undefined;
  aendern: (wert: T) => void;
  beschriftung: string;
}) {
  const theme = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={beschriftung} style={styles.chips}>
      {optionen.map((o) => {
        const aktiv = o.wert === wert;
        return (
          <Pressable
            key={o.wert}
            accessibilityRole="radio"
            accessibilityState={{ checked: aktiv }}
            onPress={() => aendern(o.wert)}
            style={({ pressed }) => [
              styles.chip,
              {
                borderColor: aktiv ? theme.text : theme.backgroundSelected,
                backgroundColor: aktiv ? theme.text : theme.flaeche,
              },
              pressed && { opacity: 0.7 },
            ]}
          >
            <ThemedText type="small" style={{ color: aktiv ? theme.background : theme.text }}>
              {o.text}
            </ThemedText>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Rundes Symbol als Knopf, z. B. die Pfeile im Kalender. */
export function SymbolKnopf({
  zeichen,
  beschriftung,
  hinweis,
  onPress,
  onLongPress,
}: {
  zeichen: ZeichenName;
  beschriftung: string;
  hinweis?: string;
  onPress: () => void;
  onLongPress?: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={beschriftung}
      accessibilityHint={hinweis}
      onPress={onPress}
      onLongPress={onLongPress}
      hitSlop={6}
      style={({ pressed }) => [
        styles.symbolKnopf,
        { borderColor: theme.backgroundSelected, backgroundColor: theme.flaeche },
        pressed && { opacity: 0.6 },
      ]}
    >
      <Zeichen name={zeichen} groesse={18} />
    </Pressable>
  );
}

/** Blatt, das von unten hereinfährt: Details und Formulare über der Seite. */
export function Blatt({
  sichtbar,
  titel,
  schliessen,
  children,
}: {
  sichtbar: boolean;
  titel: string;
  schliessen: () => void;
  children: ReactNode;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={sichtbar}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={schliessen}
    >
      <View style={{ flex: 1, backgroundColor: theme.background }}>
        <View style={[styles.blattKopf, { borderColor: theme.backgroundSelected }]}>
          <ThemedText type="subtitle" accessibilityRole="header" style={{ flex: 1 }}>
            {titel}
          </ThemedText>
          <SymbolKnopf zeichen="schliessen" beschriftung="Schließen" onPress={schliessen} />
        </View>
        <ScrollView
          contentContainerStyle={[
            styles.seite,
            { paddingTop: Spacing.three, paddingBottom: insets.bottom + Spacing.five },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.inhalt}>{children}</View>
        </ScrollView>
      </View>
    </Modal>
  );
}

/** Kurzes Häkchen in der Bildschirmmitte nach dem Speichern, z. B. „Termin angelegt“. */
export function Haekchen({ text, weg }: { text: string | null; weg: () => void }) {
  const theme = useTheme();
  useEffect(() => {
    if (!text) return;
    const t = setTimeout(weg, 1400);
    return () => clearTimeout(t);
  }, [text, weg]);
  return (
    <Modal transparent visible={text !== null} animationType="fade" onRequestClose={weg}>
      <View style={styles.haekchenRahmen} pointerEvents="none" accessibilityLiveRegion="polite">
        <View style={[styles.haekchen, { backgroundColor: theme.flaeche }]}>
          <View style={styles.haekchenKreis}>
            <SymbolView name={ZEICHEN.haken} size={34} tintColor="#FFFFFF" weight="bold" />
          </View>
          <ThemedText type="smallBold">{text}</ThemedText>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  seite: { paddingHorizontal: Spacing.three, paddingBottom: Spacing.six, alignItems: "center" },
  inhalt: { width: "100%", maxWidth: MaxContentWidth, gap: Spacing.three },
  karte: { borderRadius: 16, borderWidth: 1, padding: Spacing.three, gap: Spacing.two },
  knopf: {
    minHeight: 44,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  eingabe: {
    minHeight: 44,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
  },
  abzeichen: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
    alignSelf: "flex-start",
  },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: Spacing.two },
  haekchenRahmen: { flex: 1, alignItems: "center", justifyContent: "center" },
  haekchen: {
    alignItems: "center",
    gap: Spacing.three,
    borderRadius: 24,
    paddingHorizontal: Spacing.five,
    paddingVertical: Spacing.four,
    boxShadow: "0 12px 32px rgba(0,0,0,0.2)",
  },
  haekchenKreis: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#059669",
  },
  chip: {
    minHeight: 36,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
    justifyContent: "center",
  },
  symbolKnopf: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  blattKopf: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  leer: {
    borderWidth: 1,
    borderStyle: "dashed",
    borderRadius: 16,
    padding: Spacing.four,
    alignItems: "center",
    gap: Spacing.two,
  },
});
