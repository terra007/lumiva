import { useQueryClient } from "@tanstack/react-query";
import { Linking } from "react-native";
import { Spacing } from "@/constants/theme";
import { apiUrl } from "@/lib/api-url";
import { authClient } from "@/lib/auth";
import { ThemedText } from "./themed-text";
import { Karte, Knopf, Seite } from "./ui";

/**
 * Angemeldet, aber ohne Zwei-Faktor-Anmeldung: Die API lässt dann nichts zu.
 * Eingerichtet wird im Browser (QR-Code scannen geht am selben Handy schlecht).
 */
export function ZweiFaktorFehlt({ erneutPruefen }: { erneutPruefen: () => void }) {
  const queryClient = useQueryClient();
  return (
    <Seite titel="Konto absichern" untertitel="Zwei-Faktor-Anmeldung">
      <Karte style={{ gap: Spacing.three }}>
        <ThemedText>
          LUMIVA verlangt zusätzlich zum Passwort einen Code aus einer Authenticator-App. Richte sie
          einmal in der Web-App ein, am besten am Computer. Danach geht es hier weiter.
        </ThemedText>
        <Knopf
          text="In der Web-App einrichten"
          onPress={() => Linking.openURL(`${apiUrl()}/zwei-faktor`)}
        />
        <Knopf text="Erledigt, erneut prüfen" art="zweit" onPress={erneutPruefen} />
        <Knopf
          text="Abmelden"
          art="zweit"
          onPress={async () => {
            await authClient.signOut();
            queryClient.clear();
          }}
        />
      </Karte>
    </Seite>
  );
}
