import { Alert, Platform } from "react-native";

/** Rückfrage vor einer Aktion, die sich nicht rückgängig machen lässt. Im Browser per `confirm`. */
export function bestaetigen(frage: string, knopf = "Löschen"): Promise<boolean> {
  if (Platform.OS === "web") return Promise.resolve(window.confirm(frage));
  return new Promise((fertig) =>
    Alert.alert(frage, undefined, [
      { text: "Abbrechen", style: "cancel", onPress: () => fertig(false) },
      { text: knopf, style: "destructive", onPress: () => fertig(true) },
    ]),
  );
}
