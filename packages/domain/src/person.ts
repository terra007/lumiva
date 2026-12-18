/**
 * Vorname aus dem Anzeigenamen eines Kontos, z. B. für die Begrüßung.
 * Akademische Grade davor (Mag., Dr., DDr., Prof., MMag. …) und alles nach einem Komma
 * („Lena Hofer, MSc“) fallen weg: „Mag. Dr. Lena Hofer“ → „Lena“.
 */
export function vorname(name: string): string {
  const woerter = name.split(",")[0]?.trim().split(/\s+/) ?? [];
  // Grade enden mit Punkt (Mag., Dr., Univ.-Prof.); Vornamen nicht.
  return woerter.find((w) => w && !w.endsWith(".")) ?? name.trim();
}
