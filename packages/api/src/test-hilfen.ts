// Hilfen für Tests gegen better-auth ohne Browser.

/** Cookies aus einer Antwort für die nächste Anfrage, wie ein Browser. */
export function cookies(antwort: Response, bisher = new Headers()): Headers {
  const glas = new Map(
    (bisher.get("cookie") ?? "")
      .split("; ")
      .filter(Boolean)
      .map((c) => c.split("=", 2) as [string, string]),
  );
  for (const zeile of antwort.headers.getSetCookie()) {
    const [paar = "", ...attribute] = zeile.split("; ");
    const [name = "", wert = ""] = paar.split("=", 2);
    if (attribute.some((a) => /^max-age=0$/i.test(a)) || wert === "") glas.delete(name);
    else glas.set(name, wert);
  }
  return new Headers({ cookie: [...glas].map(([n, w]) => `${n}=${w}`).join("; ") });
}
