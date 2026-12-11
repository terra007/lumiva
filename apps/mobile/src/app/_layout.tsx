import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { useEffect, useState } from "react";
import { useColorScheme } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Anmelden } from "@/components/anmelden";
import { AppSperre } from "@/components/app-sperre";
import { Laden } from "@/components/ui";
import { ZweiFaktorFehlt } from "@/components/zwei-faktor-fehlt";
import { authClient } from "@/lib/auth";
import { ApiProvider } from "@/lib/trpc";

SplashScreen.preventAutoHideAsync();

export default function Wurzel() {
  const schema = useColorScheme();
  const { data: sitzung, isPending, refetch } = authClient.useSession();
  // Nur beim ersten Laden warten. Später lädt die Sitzung z. B. nach dem Passwort neu; dann darf die
  // Anmeldung nicht verschwinden, sonst geht der Schritt „Code aus der App“ verloren.
  const [bereit, setBereit] = useState(false);
  // War beim Start schon jemand angemeldet, sperrt die App sofort; nach einer frischen Anmeldung
  // mit Passwort und Code nicht noch einmal.
  const [mitSitzungGestartet, setMitSitzungGestartet] = useState(false);
  if (!isPending && !bereit) {
    setBereit(true);
    setMitSitzungGestartet(!!sitzung);
  }
  // Nach dem Abmelden zählt die nächste Anmeldung als frisch.
  if (bereit && !sitzung && mitSitzungGestartet) setMitSitzungGestartet(false);
  useEffect(() => {
    if (bereit) SplashScreen.hideAsync();
  }, [bereit]);

  return (
    <SafeAreaProvider>
      <ThemeProvider value={schema === "dark" ? DarkTheme : DefaultTheme}>
        <ApiProvider>
          {!bereit ? (
            <Laden />
          ) : !sitzung ? (
            <Anmelden />
          ) : !sitzung.user.twoFactorEnabled ? (
            <ZweiFaktorFehlt erneutPruefen={() => refetch()} />
          ) : (
            <AppSperre sofort={mitSitzungGestartet}>
              <Stack>
                <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
                <Stack.Screen
                  name="patient/[id]"
                  options={{ title: "Patient", headerBackTitle: "Zurück" }}
                />
              </Stack>
            </AppSperre>
          )}
        </ApiProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
