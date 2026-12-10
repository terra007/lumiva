import { useSyncExternalStore } from "react";
import { useColorScheme as useRNColorScheme } from "react-native";

const nichts = () => () => {};

/**
 * Für statisches Rendern: Auf dem Server und beim ersten Rendern im Browser hell,
 * danach das Schema des Geräts.
 */
export function useColorScheme() {
  const hydriert = useSyncExternalStore(
    nichts,
    () => true,
    () => false,
  );
  const colorScheme = useRNColorScheme();
  return hydriert ? colorScheme : "light";
}
