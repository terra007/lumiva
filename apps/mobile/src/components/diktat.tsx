import {
  type AudioRecorder,
  type RecordingOptions,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";
import { File } from "expo-file-system";
import { type RefObject, useEffect, useRef, useState } from "react";
import { Platform, View } from "react-native";
import { ThemedText } from "@/components/themed-text";
import { Fehler, Knopf, Reihe } from "@/components/ui";
import { Spacing } from "@/constants/theme";
import { apiFetch } from "@/lib/auth";
import { fehlerText } from "@/lib/format";

type Modus = "diktat" | "sitzung";
type Phase = Modus | "verarbeitung" | null;
export type Entwurf = { transkript: string; entwurf: string };

// Wie in der Web-App: 32 kbit/s mono reichen für Sprache, 50 Minuten sind dann etwa 12 MB.
const OPTIONEN: RecordingOptions = {
  ...RecordingPresets.HIGH_QUALITY,
  numberOfChannels: 1,
  sampleRate: 22050,
  bitRate: 32_000,
  web: { mimeType: "audio/webm", bitsPerSecond: 32_000 },
};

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

/** Aufnahme beenden und ihre Adresse liefern; scheitert stop(), gilt die gemerkte Datei. */
function stoppen(
  rekorder: AudioRecorder,
  laufend: RefObject<{ uri: string | null } | null>,
): Promise<string | null> {
  const vorher = laufend.current?.uri ?? null;
  laufend.current = null;
  return rekorder.stop().then(
    () => rekorder.uri ?? vorher,
    () => vorher ?? rekorder.uri,
  );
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
  const [phase, setPhase] = useState<Phase>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  // Datei der laufenden Aufnahme (nativ schon nach prepareToRecordAsync bekannt).
  const laufend = useRef<{ uri: string | null } | null>(null);

  // Bildschirm verlassen: Aufnahme verwerfen, nichts hochladen. useAudioRecorder gibt den
  // Rekorder dabei selbst frei, stop() kann also scheitern: Die Datei trotzdem löschen.
  useEffect(
    () => () => {
      if (laufend.current) stoppen(rekorder, laufend).then(aufnahmeVerwerfen);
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
      setPhase(neu);
    } catch {
      setFehler("Die Aufnahme konnte nicht starten.");
    }
  }

  async function beenden() {
    if (phase !== "diktat" && phase !== "sitzung") return;
    const gesendet = phase;
    setPhase("verarbeitung");
    const uri = await stoppen(rekorder, laufend);
    try {
      await setAudioModeAsync({ allowsRecording: false }).catch(() => {});
      if (!uri) setFehler("Die Aufnahme ist fehlgeschlagen. Bitte noch einmal versuchen.");
      else fertig(await senden(uri, gesendet));
    } catch (e) {
      setFehler(fehlerText(e));
    } finally {
      aufnahmeVerwerfen(uri);
      setPhase(null);
    }
  }

  async function senden(uri: string, gesendet: Modus): Promise<Entwurf> {
    const daten = new FormData();
    if (Platform.OS === "web") {
      daten.append("audio", await (await fetch(uri)).blob(), "aufnahme.webm");
      URL.revokeObjectURL(uri);
    } else {
      // React Native lädt die Datei selbst aus dem Cache hoch.
      daten.append("audio", { uri, name: "aufnahme.m4a", type: "audio/mp4" } as unknown as Blob);
    }
    daten.append("patientId", patientId);
    daten.append("art", art);
    daten.append("modus", gesendet);
    const antwort = await apiFetch("/api/ki/entwurf", { method: "POST", body: daten });
    const ergebnis = (await antwort.json().catch(() => ({}))) as Partial<Entwurf> & {
      fehler?: string;
    };
    if (!antwort.ok || !ergebnis.entwurf) {
      // Der Server schickt zu jedem Fehler eine Meldung ohne Gesundheitsdaten.
      throw new Error(
        ergebnis.fehler ?? `Die KI konnte keinen Entwurf erstellen (Fehler ${antwort.status}).`,
      );
    }
    return { entwurf: ergebnis.entwurf, transkript: ergebnis.transkript ?? "" };
  }

  return (
    <View style={{ gap: Spacing.two }}>
      {phase === "verarbeitung" ? (
        <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite">
          Die KI schreibt den Entwurf … das kann ein bis zwei Minuten dauern.
        </ThemedText>
      ) : phase ? (
        <View style={{ gap: Spacing.two }}>
          <Laufzeit rekorder={rekorder} text={phase === "diktat" ? "Diktat" : "Sitzung"} />
          <Knopf text="Beenden und Entwurf erstellen" onPress={beenden} />
        </View>
      ) : (
        <Reihe>
          <Knopf text="Diktat aufnehmen" art="zweit" onPress={() => starten("diktat")} />
          <Knopf
            text="Sitzung aufnehmen"
            art="zweit"
            deaktiviert={!sitzungErlaubt}
            onPress={() => starten("sitzung")}
          />
        </Reihe>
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

/** Laufzeit der Aufnahme; fragt den Rekorder nur ab, solange sie läuft. */
function Laufzeit({ rekorder, text }: { rekorder: AudioRecorder; text: string }) {
  const stand = useAudioRecorderState(rekorder, 1000);
  return (
    <ThemedText type="smallBold" themeColor="gefahr" accessibilityLiveRegion="polite">
      ● {text} läuft · {dauer(stand.durationMillis)}
    </ThemedText>
  );
}
