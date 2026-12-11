/** Zahlungsarten, die jede helloCash-Kasse kennt („built-in types“). */
export const ZAHLUNGSARTEN = ["Bar", "Bankomat", "Kreditkarte"] as const;
export type Zahlungsart = (typeof ZAHLUNGSARTEN)[number];

/** Beschriftung der Zahlungsarten beim Kassieren, in Web und App gleich. */
export const ZAHLUNGSART_TEXT: Record<Zahlungsart, string> = {
  Bar: "Bar",
  Bankomat: "Bankomatkarte",
  Kreditkarte: "Kreditkarte",
};
