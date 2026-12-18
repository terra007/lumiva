/**
 * Schmale Anbindung an Mollie für Kartenzahlungen mit Tap to Pay, API v2
 * (https://docs.mollie.com/docs/integrating-in-person-payments, „server-side API method“).
 *
 * - Geräte der Praxis: GET /v2/terminals. Die Mollie-App mit Tap to Pay zählt als Gerät.
 * - Zahlung an ein Gerät schicken: POST /v2/payments mit method „pointofsale“ und terminalId;
 *   Mollie zeigt sie dort sofort zum Kassieren an.
 * - Ergebnis: GET /v2/payments/{id}. Fertig erst bei paid, failed, canceled oder expired
 *   („Do not complete the sale until Mollie reports a final payment state“).
 * - Abbrechen, solange offen: DELETE /v2/payments/{id}.
 *
 * Den API-Schlüssel (live_… oder test_…) legt der Inhaber im Mollie-Dashboard unter
 * Entwickler → API-Schlüssel an. An Mollie gehen nur Betrag und eine Beschreibung mit Datum bzw.
 * Nummer der Honorarnote, nie Namen oder Diagnosen.
 */

/** Für Tests kann die Adresse umgestellt werden. */
function basis(): string {
  return (process.env.LUMIVA_MOLLIE_URL || "https://api.mollie.com/v2").replace(/\/$/, "");
}

export class MollieFehler extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export type Geraet = { id: string; name: string; aktiv: boolean };

export type MollieStatus =
  | "open"
  | "pending"
  | "authorized"
  | "paid"
  | "canceled"
  | "expired"
  | "failed";

export type MollieZahlung = {
  id: string;
  status: MollieStatus;
  /** Debit- oder Kreditkarte, sofern Mollie es meldet. */
  kartenart: "debit" | "credit" | null;
  /** Nur im Testmodus: Seite, um das Ergebnis der Testzahlung festzulegen. */
  testLink: string | null;
};

/** Ganze Cent als Betrag für Mollie („140.00“). */
export function centZuMollie(cent: number): string {
  if (!Number.isInteger(cent) || cent <= 0)
    throw new Error("Betrag muss positiv und in ganzen Cent sein");
  return (cent / 100).toFixed(2);
}

export function istTestSchluessel(schluessel: string): boolean {
  return schluessel.startsWith("test_");
}

type RohZahlung = {
  id: string;
  status: MollieStatus;
  details?: { cardFunding?: string } | null;
  _links?: { changePaymentState?: { href?: string } };
};

function zahlung(r: RohZahlung): MollieZahlung {
  const art = r.details?.cardFunding;
  const link = r._links?.changePaymentState?.href ?? null;
  return {
    id: r.id,
    status: r.status,
    kartenart: art === "debit" || art === "credit" ? art : null,
    testLink: link && /^https:\/\//.test(link) ? link : null,
  };
}

export function mollieClient(schluessel: string, abruf: typeof fetch = fetch) {
  async function anfrage<T>(
    methode: "GET" | "POST" | "DELETE",
    pfad: string,
    inhalt?: unknown,
  ): Promise<T> {
    let antwort: Response;
    try {
      antwort = await abruf(`${basis()}${pfad}`, {
        method: methode,
        headers: {
          authorization: `Bearer ${schluessel}`,
          accept: "application/json",
          ...(inhalt === undefined ? {} : { "content-type": "application/json" }),
        },
        body: inhalt === undefined ? undefined : JSON.stringify(inhalt),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new MollieFehler("Mollie ist nicht erreichbar.", 0);
    }
    if (antwort.ok) return (await antwort.json()) as T;
    // Nur bekannte Gründe weitergeben, nie den Inhalt der Antwort.
    if (antwort.status === 401)
      throw new MollieFehler("Der Mollie-API-Schlüssel ist ungültig (Einstellungen).", 401);
    if (antwort.status === 403)
      throw new MollieFehler(
        "Dem Mollie-Schlüssel fehlt die Berechtigung für Kartenzahlungen vor Ort.",
        403,
      );
    if (antwort.status === 404) throw new MollieFehler("Bei Mollie nicht gefunden.", 404);
    if (antwort.status === 422)
      throw new MollieFehler(
        "Mollie hat die Zahlung abgelehnt. Ist Tap to Pay (Point of Sale) im Mollie-Konto aktiv und das Gerät verbunden?",
        422,
      );
    throw new MollieFehler(`Mollie hat die Anfrage abgelehnt (${antwort.status}).`, antwort.status);
  }

  return {
    /** Geräte der Praxis: Terminals und die Mollie-App mit Tap to Pay. */
    async geraete(): Promise<Geraet[]> {
      const r = await anfrage<{
        _embedded?: {
          terminals?: {
            id: string;
            description?: string | null;
            brand?: string | null;
            model?: string | null;
            status?: string;
          }[];
        };
      }>("GET", "/terminals?limit=250");
      return (r._embedded?.terminals ?? []).map((t) => ({
        id: t.id,
        name: t.description || [t.brand, t.model].filter(Boolean).join(" ") || t.id,
        aktiv: t.status !== "inactive",
      }));
    },

    /** Schickt eine Zahlung an das Gerät; dort erscheint sie gleich zum Kassieren. */
    async zahlungAnlegen(z: {
      betragCent: number;
      beschreibung: string;
      terminalId: string;
    }): Promise<MollieZahlung> {
      return zahlung(
        await anfrage<RohZahlung>("POST", "/payments", {
          amount: { currency: "EUR", value: centZuMollie(z.betragCent) },
          description: z.beschreibung,
          method: "pointofsale",
          terminalId: z.terminalId,
        }),
      );
    },

    async zahlungLaden(id: string): Promise<MollieZahlung> {
      return zahlung(await anfrage<RohZahlung>("GET", `/payments/${encodeURIComponent(id)}`));
    },

    /** Bricht eine offene Zahlung ab. Schon fertig (oder nicht mehr abbrechbar): kein Fehler. */
    async zahlungAbbrechen(id: string): Promise<void> {
      try {
        await anfrage("DELETE", `/payments/${encodeURIComponent(id)}`);
      } catch (e) {
        if (!(e instanceof MollieFehler && (e.status === 404 || e.status === 422))) throw e;
      }
    },
  };
}

/** Ob Mollie die Zahlung abgeschlossen hat (Erfolg oder nicht). */
export function mollieFertig(status: MollieStatus): boolean {
  return status === "paid" || status === "canceled" || status === "expired" || status === "failed";
}
