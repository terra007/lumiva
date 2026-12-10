import {
  type RecordingOptions,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";
import { File } from "expo-file-system";
import { useEffect, useRef, useState } from "react";
import { Platform, View } from "react-native";
import { ThemedText } from "@/components/themed-text";
import { Fehler, Knopf } from "@/components/ui";
import { Spacing } from "@/constants/theme";
import { apiUrl } from "@/lib/api-url";
import { sitzungsCookie } from "@/lib/auth";

type Modus = "diktat" | "sitzung";
export type Entwurf = { transkript: string; entwurf: string };

// Wie in der Web-App: 32 kbit/s mono reichen für Sprache, 50 Minuten sind dann etwa 12 MB.
const OPTIONEN: RecordingOptions = {
  ...RecordingPresets.HIGH_QUALITY,
  numberOfChannels: 1,
  sampleRate: 22050,
  bitRate: 32_000,
  web: { mimeType: "audio/webm", bitsPerSecond: 32_000 },
};

/** Fehler mit einer Meldung für den Benutzer (vom Server, ohne Gesundheitsdaten). */
class Meldung extends Error {}

function dauer(ms: number) {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * Aufnahme am Gerät verwerfen. Auf iOS und Android liegt sie als Datei im Cache und wäre dort
 * unverschlüsselt: sofort nach dem Hochladen löschen. Im Browser ist es eine Blob-Adresse.
 */
function aufnahmeVerwerfen(uri: string | null) {
  if (!uri) return;
  if (Platform.OS === "web") {
    URL.revokeObjectURL(uri);
    return;
  }
  try {
    const datei = new File(uri);
    if (datei.exists) datei.delete();
  } catch {
    // Nichts zu tun: Die Datei ist schon weg.
  }
}

/**
 * Diktat oder Sitzung aufnehmen, Doku-Entwurf von der KI auf dem eigenen Server.
 * Wie in der Web-App: Die Aufnahme geht nur an den eigenen Server und wird nicht gespeichert;
 * der Entwurf landet im Formular und wird erst mit „Eintrag speichern“ gespeichert.
 */
export function Diktat({
  patientId,
  art,
  sitzungErlaubt,
  fertig,
}: {
  patientId: string;
  art: string;
  sitzungErlaubt: boolean;
  fertig: (e: Entwurf) => void;
}) {
  const rekorder = useAudioRecorder(OPTIONEN);
  const stand = useAudioRecorderState(rekorder, 500);
  const [modus, setModus] = useState<Modus | null>(null);
  const [verarbeitung, setVerarbeitung] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  // Datei der laufenden Aufnahme (nativ schon nach prepareToRecordAsync bekannt).
  const laufend = useRef<{ uri: string | null } | null>(null);

  // Bildschirm verlassen: Aufnahme verwerfen, nichts hochladen. useAudioRecorder gibt den
  // Rekorder dabei selbst frei, stop() kann also scheitern: Die Datei trotzdem löschen.
  useEffect(
    () => () => {
      const aufnahme = laufend.current;
      if (!aufnahme) return;
      laufend.current = null;
      rekorder
        .stop()
        .catch(() => {})
        .finally(() => aufnahmeVerwerfen(aufnahme.uri ?? rekorder.uri));
    },
    [rekorder],
  );

  async function starten(neu: Modus) {
    setFehler(null);
    const erlaubnis = await requestRecordingPermissionsAsync();
    if (!erlaubnis.granted) {
      setFehler(
        Platform.OS === "web"
          ? "Kein Zugriff auf das Mikrofon. Bitte im Browser erlauben."
          : "Kein Zugriff auf das Mikrofon. Bitte in den Einstellungen für LUMIVA erlauben.",
      );
      return;
    }
    try {
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
      await rekorder.prepareToRecordAsync();
      laufend.current = { uri: rekorder.uri };
      rekorder.record();
      setModus(neu);
    } catch {
      setFehler("Die Aufnahme konnte nicht starten.");
    }
  }

  async function beenden() {
    if (!modus) return;
    const gesendet = modus;
    const aufnahme = laufend.current;
    laufend.current = null;
    setModus(null);
    setVerarbeitung(true);
    let uri = aufnahme?.uri ?? null;
    try {
      try {
        await rekorder.stop();
        uri = rekorder.uri ?? uri;
      } catch {
        uri = uri ?? rekorder.uri;
      }
      await setAudioModeAsync({ allowsRecording: false }).catch(() => {});
      if (!uri) {
        setFehler("Die Aufnahme ist fehlgeschlagen. Bitte noch einmal versuchen.");
        return;
      }
      fertig(await senden(uri, gesendet));
    } catch (e) {
      setFehler(e instanceof Meldung ? e.message : "Der Server ist nicht erreichbar.");
    } finally {
      aufnahmeVerwerfen(uri);
      setVerarbeitung(false);
    }
  }

  async function senden(uri: string, gesendet: Modus): Promise<Entwurf> {
    const daten = new FormData();
    if (Platform.OS === "web") {
      daten.append("audio", await (await fetch(uri)).blob(), "aufnahme.webm");
    } else {
      // React Native lädt die Datei selbst aus dem Cache hoch.
      daten.append("audio", { uri, name: "aufnahme.m4a", type: "audio/mp4" } as unknown as Blob);
    }
    daten.append("patientId", patientId);
    daten.append("art", art);
    daten.append("modus", gesendet);
    // Native App: Sitzung als Cookie-Kopf und „x-lumiva-app“ statt Origin (Schutz vor CSRF
    // in apps/web/src/app/api/ki/entwurf/route.ts). Im Browser schickt er beides selbst.
    const cookie = sitzungsCookie();
    const antwort = await fetch(`${apiUrl()}/api/ki/entwurf`, {
      method: "POST",
      body: daten,
      credentials: "include",
      headers: Platform.OS === "web" ? {} : { "x-lumiva-app": "1", ...(cookie ? { cookie } : {}) },
    });
    const ergebnis = (await antwort.json().catch(() => ({}))) as Partial<Entwurf> & {
      fehler?: string;
    };
    if (!antwort.ok || !ergebnis.entwurf) {
      throw new Meldung(
        ergebnis.fehler ??
          (antwort.status === 413
            ? "Die Aufnahme ist zu lang."
            : `Die KI konnte keinen Entwurf erstellen (Fehler ${antwort.status}).`),
      );
    }
    return { entwurf: ergebnis.entwurf, transkript: ergebnis.transkript ?? "" };
  }

  return (
    <View style={{ gap: Spacing.two }}>
      {verarbeitung ? (
        <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite">
          Die KI schreibt den Entwurf … das kann ein bis zwei Minuten dauern.
        </ThemedText>
      ) : modus ? (
        <View style={{ gap: Spacing.two }}>
          <ThemedText type="smallBold" themeColor="gefahr" accessibilityLiveRegion="polite">
            ● {modus === "diktat" ? "Diktat" : "Sitzung"} läuft · {dauer(stand.durationMillis)}
          </ThemedText>
          <Knopf text="Beenden und Entwurf erstellen" onPress={beenden} />
        </View>
      ) : (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: Spacing.two }}>
          <Knopf text="Diktat aufnehmen" art="zweit" onPress={() => starten("diktat")} />
          <Knopf
            text="Sitzung aufnehmen"
            art="zweit"
            deaktiviert={!sitzungErlaubt}
            onPress={() => starten("sitzung")}
          />
        </View>
      )}
      <ThemedText type="small" themeColor="textSecondary">
        KI auf deinem eigenen Server. Die Aufnahme wird nicht gespeichert, nur dein geprüfter
        Eintrag und das Transkript, wenn du es nicht leerst.
        {!sitzungErlaubt &&
          " Sitzungen aufnehmen geht erst mit eingetragener Einwilligung des Patienten (in der Web-App)."}
      </ThemedText>
      {fehler && <Fehler text={fehler} />}
    </View>
  );
}
