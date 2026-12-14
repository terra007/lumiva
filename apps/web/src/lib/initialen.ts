/** Anfangsbuchstaben von Vor- und Nachname, Titel wie „Mag.“ oder „Dr.“ übersprungen. */
export function initialen(name: string): string {
  const teile = name.split(/\s+/).filter((t) => t && !t.endsWith("."));
  return (
    (teile[0]?.[0] ?? "") + (teile.length > 1 ? (teile.at(-1)?.[0] ?? "") : "")
  ).toUpperCase();
}
