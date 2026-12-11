import { useQueryClient } from "@tanstack/react-query";
import {
  AuthenticationType,
  authenticateAsync,
  getEnrolledLevelAsync,
  SecurityLevel,
  supportedAuthenticationTypesAsync,
} from "expo-local-authentication";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { AppState, Modal, Platform, View } from "react-native";
import { Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { authClient } from "@/lib/auth";
import { ThemedText } from "./themed-text";
import { Fehler, Knopf } from "./ui";

/** So lange darf die App im Hintergrund sein, ohne dass sie beim Zurückkommen sperrt. */
const SPERRE_NACH_MS = 60_000;

/** Abbrüche durch den Benutzer oder das System sind keine Fehler, die man anzeigen muss. */
const STILL = new Set(["user_cancel", "system_cancel", "app_cancel"]);

/**
 * Fragt Face ID, Touch ID oder den Gerätecode ab. true: entsperrt; false: abgebrochen.
 * Ohne Gerätecode kann iOS nichts prüfen; dann ist auch das Handy selbst ungesperrt.
 */
async function abfragen(): Promise<boolean | "fehler"> {
  try {
    if ((await getEnrolledLevelAsync()) === SecurityLevel.NONE) return true;
    const r = await authenticateAsync({
      promptMessage: "LUMIVA entsperren",
      cancelLabel: "Abbrechen",
      fallbackLabel: "Code eingeben",
    });
    if (r.success) return true;
    return STILL.has(r.error) ? false : "fehler";
  } catch {
    return "fehler";
  }
}

/**
 * Sperrt die angemeldete App mit Face ID, Touch ID oder dem Gerätecode: beim Start mit einer
 * gespeicherten Sitzung und nach mehr als einer Minute im Hintergrund. Im App-Umschalter deckt
 * ein leerer Schirm die Patientendaten ab. Die Anmeldung selbst (Passwort und Zwei-Faktor-Code)
 * bleibt unverändert; die Sperre schützt das entsperrte Handy, falls es jemand anderer in der
 * Hand hat. Im Browser gibt es keine Sperre.
 */
export function AppSperre({ sofort, children }: { sofort: boolean; children: ReactNode }) {
  const aktiv = Platform.OS !== "web";
  const theme = useTheme();
  const qc = useQueryClient();
  const [gesperrt, setGesperrt] = useState(aktiv && sofort);
  const [verdeckt, setVerdeckt] = useState(false);
  const [pruefe, setPruefe] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [art, setArt] = useState("Gerätecode");
  const imHintergrundSeit = useRef<number | null>(null);

  const anwenden = useCallback((ergebnis: boolean | "fehler") => {
    setPruefe(false);
    if (ergebnis === true) setGesperrt(false);
    if (ergebnis === "fehler") setFehler("Entsperren hat nicht geklappt. Versuche es erneut.");
  }, []);
  const entsperren = useCallback(() => {
    setPruefe(true);
    setFehler(null);
    abfragen().then(anwenden);
  }, [anwenden]);

  useEffect(() => {
    if (!aktiv) return;
    supportedAuthenticationTypesAsync().then((typen) => {
      if (typen.includes(AuthenticationType.FACIAL_RECOGNITION))
        setArt(Platform.OS === "ios" ? "Face ID" : "Gesichtserkennung");
      else if (typen.includes(AuthenticationType.FINGERPRINT))
        setArt(Platform.OS === "ios" ? "Touch ID" : "Fingerabdruck");
    });
  }, [aktiv]);

  // Beim Start gleich nachfragen, ohne erst auf den Knopf zu warten.
  useEffect(() => {
    if (aktiv && sofort) abfragen().then(anwenden);
  }, [aktiv, sofort, anwenden]);

  useEffect(() => {
    if (!aktiv) return;
    const abo = AppState.addEventListener("change", (stand) => {
      // „inactive“ kommt auch, solange die Face-ID-Abfrage selbst offen ist; sperren erst ab
      // „background“, abdecken schon vorher (der App-Umschalter macht dann sein Bild).
      if (stand === "inactive") setVerdeckt(true);
      if (stand === "background") {
        setVerdeckt(true);
        imHintergrundSeit.current ??= Date.now();
      }
      if (stand === "active") {
        setVerdeckt(false);
        const seit = imHintergrundSeit.current;
        imHintergrundSeit.current = null;
        if (seit !== null && Date.now() - seit > SPERRE_NACH_MS) {
          setGesperrt(true);
          entsperren();
        }
      }
    });
    return () => abo.remove();
  }, [aktiv, entsperren]);

  return (
    <>
      {children}
      {/* Als Modal, damit die Sperre auch über offenen Blättern (selbst Modals) liegt. */}
      <Modal
        visible={gesperrt || verdeckt}
        animationType="none"
        presentationStyle="fullScreen"
        // Android-Zurück schließt die Sperre nicht.
        onRequestClose={() => {}}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: theme.background,
            alignItems: "center",
            justifyContent: "center",
            padding: Spacing.four,
            gap: Spacing.three,
          }}
        >
          <ThemedText type="title" accessibilityRole="header">
            LUMIVA
          </ThemedText>
          {gesperrt && (
            <View style={{ width: "100%", maxWidth: 360, gap: Spacing.three }}>
              <ThemedText type="small" themeColor="textSecondary" style={{ textAlign: "center" }}>
                Gesperrt, damit niemand anderer die Praxisdaten sieht.
              </ThemedText>
              {fehler && <Fehler text={fehler} />}
              <Knopf text={`Mit ${art} entsperren`} deaktiviert={pruefe} onPress={entsperren} />
              <Knopf
                text="Abmelden"
                art="zweit"
                deaktiviert={pruefe}
                onPress={async () => {
                  await authClient.signOut();
                  qc.clear();
                }}
              />
            </View>
          )}
        </View>
      </Modal>
    </>
  );
}
