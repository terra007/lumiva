import { useState } from "react";
import { KeyboardAvoidingView, Linking, Platform, Pressable, View } from "react-native";
import { Spacing } from "@/constants/theme";
import { apiUrl } from "@/lib/api-url";
import { authClient, authFehler } from "@/lib/auth";
import { ThemedText } from "./themed-text";
import { Eingabe, Fehler, Karte, Knopf, Seite } from "./ui";

type Schritt = "zugang" | "code" | "wiederherstellung";

export function Anmelden() {
  const [schritt, setSchritt] = useState<Schritt>("zugang");
  const [email, setEmail] = useState("");
  const [passwort, setPasswort] = useState("");
  const [code, setCode] = useState("");
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  async function anmelden() {
    if (laeuft || !email || !passwort) return;
    setLaeuft(true);
    setFehler(null);
    try {
      const { data, error } = await authClient.signIn.email({
        email: email.trim(),
        password: passwort,
      });
      if (error) return setFehler(authFehler(error));
      // Mit Zwei-Faktor-Anmeldung kommt erst die Frage nach dem Code, dann die Sitzung.
      if (data && "twoFactorRedirect" in data && data.twoFactorRedirect) {
        setCode("");
        setSchritt("code");
      }
    } catch {
      // Ohne Netz wirft der Aufruf; der Knopf darf dann nicht gesperrt bleiben.
      setFehler("Der LUMIVA-Server ist nicht erreichbar.");
    } finally {
      setLaeuft(false);
    }
  }

  async function bestaetigen() {
    const eingabe = code.trim();
    if (laeuft || !eingabe) return;
    setLaeuft(true);
    setFehler(null);
    try {
      const { error } =
        schritt === "code"
          ? await authClient.twoFactor.verifyTotp({ code: eingabe.replace(/\s/g, "") })
          : await authClient.twoFactor.verifyBackupCode({ code: eingabe });
      if (error) {
        setFehler(authFehler(error));
        if (error.code === "INVALID_TWO_FACTOR_COOKIE") setSchritt("zugang");
      }
      // Bei Erfolg meldet useSession die Sitzung, und die App wechselt von selbst.
    } catch {
      setFehler("Der LUMIVA-Server ist nicht erreichbar.");
    } finally {
      setLaeuft(false);
    }
  }

  const zweiterFaktor = schritt !== "zugang";
  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <Seite
        titel="LUMIVA"
        kopf={
          <View style={{ gap: Spacing.one, paddingTop: Spacing.five, paddingBottom: Spacing.two }}>
            <ThemedText type="title" accessibilityRole="header" accessibilityLabel="LUMIVA">
              LUMIVA
              <ThemedText type="title" themeColor="akzent">
                .
              </ThemedText>
            </ThemedText>
            <ThemedText themeColor="textSecondary">Klarheit für deine Praxis.</ThemedText>
          </View>
        }
      >
        {zweiterFaktor ? (
          <Karte style={{ gap: Spacing.three }}>
            <ThemedText type="smallBold">Zwei-Faktor-Anmeldung</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              {schritt === "code"
                ? "Gib den sechsstelligen Code aus deiner Authenticator-App ein."
                : "Gib einen deiner Wiederherstellungscodes ein. Jeder gilt nur einmal."}
            </ThemedText>
            <Eingabe
              accessibilityLabel={
                schritt === "code" ? "Code aus der App" : "Wiederherstellungscode"
              }
              value={code}
              onChangeText={setCode}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="one-time-code"
              textContentType="oneTimeCode"
              keyboardType={schritt === "code" ? "number-pad" : "default"}
              returnKeyType="go"
              onSubmitEditing={bestaetigen}
            />
            {fehler && <Fehler text={fehler} />}
            <Knopf
              text={laeuft ? "Einen Moment …" : "Bestätigen"}
              onPress={bestaetigen}
              deaktiviert={laeuft || !code.trim()}
            />
            <Verweis
              text={
                schritt === "code"
                  ? "Kein Zugriff auf die App? Wiederherstellungscode verwenden"
                  : "Doch mit Code aus der App anmelden"
              }
              onPress={() => {
                setSchritt(schritt === "code" ? "wiederherstellung" : "code");
                setCode("");
                setFehler(null);
              }}
            />
            <Verweis
              text="Zurück"
              onPress={() => {
                setSchritt("zugang");
                setFehler(null);
              }}
            />
          </Karte>
        ) : (
          <Karte style={{ gap: Spacing.three }}>
            <View style={{ gap: Spacing.one }}>
              <ThemedText type="smallBold">E-Mail</ThemedText>
              <Eingabe
                accessibilityLabel="E-Mail"
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
                keyboardType="email-address"
                inputMode="email"
              />
            </View>
            <View style={{ gap: Spacing.one }}>
              <ThemedText type="smallBold">Passwort</ThemedText>
              <Eingabe
                accessibilityLabel="Passwort"
                value={passwort}
                onChangeText={setPasswort}
                secureTextEntry
                autoComplete="current-password"
                returnKeyType="go"
                onSubmitEditing={anmelden}
              />
            </View>
            {fehler && <Fehler text={fehler} />}
            <Knopf
              text={laeuft ? "Einen Moment …" : "Anmelden"}
              onPress={anmelden}
              deaktiviert={laeuft || !email || !passwort}
            />
            <Verweis
              text="Passwort vergessen?"
              onPress={() => Linking.openURL(`${apiUrl()}/passwort-vergessen`)}
            />
          </Karte>
        )}
        <ThemedText type="small" themeColor="textSecondary">
          Noch kein Konto? Erstelle es in der Web-App von LUMIVA und richte dort deine Praxis und
          die Zwei-Faktor-Anmeldung ein.
        </ThemedText>
      </Seite>
    </KeyboardAvoidingView>
  );
}

/** Unauffälliger Textknopf, z. B. „Passwort vergessen?“. */
export function Verweis({ text, onPress }: { text: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="link" onPress={onPress} hitSlop={8}>
      <ThemedText
        type="small"
        themeColor="textSecondary"
        style={{ textDecorationLine: "underline" }}
      >
        {text}
      </ThemedText>
    </Pressable>
  );
}
