import { tageAddieren } from "@lumiva/domain";
import { useState } from "react";
import { View } from "react-native";
import { Spacing } from "@/constants/theme";
import { datumMitTag, uhrzeitAus } from "@/lib/format";
import { ThemedText } from "./themed-text";
import { Eingabe, SymbolKnopf } from "./ui";

/**
 * Datum wählen mit Pfeilen: Tag vor und zurück, lange drücken springt eine Woche.
 * Ohne nativen Kalender, damit es auf iOS, Android und in der Web-Vorschau gleich aussieht.
 */
export function DatumWahl({ wert, aendern }: { wert: string; aendern: (datum: string) => void }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: Spacing.two }}>
      <SymbolKnopf
        zeichen="links"
        beschriftung="Einen Tag früher"
        hinweis="Lange drücken: eine Woche früher"
        onPress={() => aendern(tageAddieren(wert, -1))}
        onLongPress={() => aendern(tageAddieren(wert, -7))}
      />
      <ThemedText
        style={{ flex: 1, textAlign: "center", fontWeight: "600", fontVariant: ["tabular-nums"] }}
        accessibilityLiveRegion="polite"
      >
        {datumMitTag(wert)}
      </ThemedText>
      <SymbolKnopf
        zeichen="rechts"
        beschriftung="Einen Tag später"
        hinweis="Lange drücken: eine Woche später"
        onPress={() => aendern(tageAddieren(wert, 1))}
        onLongPress={() => aendern(tageAddieren(wert, 7))}
      />
    </View>
  );
}

/** Uhrzeit als Text „HH:MM“; meldet die gültige Uhrzeit oder null. */
export function UhrzeitFeld({
  anfang,
  aendern,
}: {
  anfang: string;
  aendern: (uhrzeit: string | null) => void;
}) {
  const [text, setText] = useState(anfang);
  const gueltig = uhrzeitAus(text) !== null;
  return (
    <View style={{ gap: Spacing.one }}>
      <Eingabe
        value={text}
        onChangeText={(t) => {
          setText(t);
          aendern(uhrzeitAus(t));
        }}
        onBlur={() => {
          const u = uhrzeitAus(text);
          if (u) setText(u);
        }}
        accessibilityLabel="Uhrzeit"
        placeholder="09:00"
        keyboardType="numbers-and-punctuation"
        maxLength={5}
      />
      {!gueltig && (
        <ThemedText type="small" themeColor="gefahr">
          Bitte als Stunde und Minute angeben, z. B. 09:30.
        </ThemedText>
      )}
    </View>
  );
}
