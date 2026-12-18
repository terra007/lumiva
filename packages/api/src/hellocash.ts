import type { Zahlungsart } from "@lumiva/domain";

/**
 * Schmale Anbindung an die Registrierkasse helloCash, API v2
 * (https://myhellocash.com/docs/api). Belege werden dort RKSV-konform signiert.
 *
 * - Beleg anlegen: POST /invoices (Beträge brutto in Euro, Steuersatz in Prozent)
 * - Karte mit Tap to Pay: POST /parked-invoices parkt den Beleg; die Praxis öffnet ihn in der
 *   helloCash-App unter „Geparkt“ und kassiert dort mit Mollie Tap to Pay. Danach gibt es ihn
 *   nicht mehr als geparkt (GET /parked-invoices/{id} → 404), sondern als Beleg (GET /invoices).
 * - Beleg stornieren: POST /invoices/{id}/cancellation
 * - Mitarbeiter (Kassier) und Steuersätze zum Einrichten: GET /employees, GET /tax-rates
 *
 * Das API-Token legt der Inhaber im helloCash-Backoffice unter Einstellungen → helloCash API an,
 * mit den Berechtigungen invoices:write, employees:read und tax_rates:read, für Tap to Pay
 * zusätzlich invoices:read, parked_invoices:read und parked_invoices:write.
 *
 * An helloCash gehen nur Betrag, Datum bzw. Nummer der Honorarnote. Nie Namen, Diagnosen oder
 * andere Gesundheitsdaten, auch nicht in Fehlermeldungen.
 */

/** Für Tests und den Testbetrieb kann die Adresse umgestellt werden. */
function basis(): string {
  return (process.env.LUMIVA_HELLOCASH_URL || "https://myhellocash.com/api/v2").replace(/\/$/, "");
}

export type Abruf = typeof fetch;

export { ZAHLUNGSARTEN, type Zahlungsart } from "@lumiva/domain";

export class HellocashFehler extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Maschinenlesbarer Grund aus der Antwort, z. B. `tax_rate_not_found`. */
    readonly code?: string,
  ) {
    super(message);
  }
}

/** Ganze Cent in Euro als Zahl, wie helloCash Preise erwartet (z. B. 90.5). */
export function centZuEuro(cent: number): number {
  if (!Number.isInteger(cent)) throw new Error("Betrag muss in ganzen Cent sein");
  return Number((cent / 100).toFixed(2));
}

/** Euro-Betrag aus der API in ganze Cent. */
export function euroZuCent(euro: number): number {
  return Math.round(euro * 100);
}

/** Meldungen für bekannte Gründe, ohne den Inhalt der Antwort weiterzugeben. */
const MELDUNGEN: Record<string, string> = {
  tax_rate_not_found:
    "Den Steuersatz gibt es in helloCash nicht. Bitte in helloCash einen Steuersatz von 0 % aktivieren.",
  cashier_not_found: "Den gewählten Kassier gibt es in helloCash nicht mehr (Einstellungen).",
  payment_method_not_found: "Diese Zahlungsart ist in helloCash ausgeschaltet.",
  rate_limited: "helloCash ist gerade ausgelastet. Bitte gleich noch einmal versuchen.",
};

export type Beleg = {
  id: number;
  nummer: string | null;
  bruttoCent: number;
  /** Digitaler Beleg für den Patienten: Seite und QR-Code (SVG als data-URI). */
  link: string | null;
  qr: string | null;
};

export type Mitarbeiter = { id: number; name: string };

/** Beleg, der aus einem geparkten Beleg wurde, nachdem ihn die Praxis in helloCash kassiert hat. */
export type KassierterBeleg = { id: number; nummer: string | null; zahlungsart: string };

export function hellocashClient(token: string, abruf: Abruf = fetch) {
  async function anfrage<T>(methode: "GET" | "POST", pfad: string, inhalt?: unknown): Promise<T> {
    let antwort: Response;
    try {
      antwort = await abruf(`${basis()}${pfad}`, {
        method: methode,
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/json",
          ...(inhalt === undefined ? {} : { "content-type": "application/json" }),
        },
        body: inhalt === undefined ? undefined : JSON.stringify(inhalt),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new HellocashFehler("helloCash ist nicht erreichbar.", 0);
    }
    if (antwort.ok) return (await antwort.json()) as T;
    const fehler = (await antwort.json().catch(() => null)) as {
      error?: { code?: string };
    } | null;
    const code = fehler?.error?.code;
    if (antwort.status === 401)
      throw new HellocashFehler("Das helloCash-API-Token ist ungültig (Einstellungen).", 401, code);
    if (antwort.status === 403)
      throw new HellocashFehler(
        "Dem helloCash-API-Token fehlt eine Berechtigung, oder der Tarif enthält keine API.",
        403,
        code,
      );
    throw new HellocashFehler(
      (code && MELDUNGEN[code]) ?? `helloCash hat die Anfrage abgelehnt (${antwort.status}).`,
      antwort.status,
      code,
    );
  }

  return {
    async mitarbeiter(): Promise<Mitarbeiter[]> {
      const r = await anfrage<{ data: { id: number; name: string }[] }>(
        "GET",
        "/employees?limit=250",
      );
      return r.data.map((m) => ({ id: m.id, name: m.name || `#${m.id}` }));
    },

    /** Aktive Steuersätze der Kasse in Prozent. */
    async steuersaetze(): Promise<number[]> {
      const r = await anfrage<{ data: { tax_rate: number | string }[] }>(
        "GET",
        "/tax-rates?status=active&limit=250",
      );
      return r.data.map((s) => Number(s.tax_rate));
    },

    /**
     * Bucht einen Beleg mit einer Position und liefert den digitalen Beleg dazu.
     * Nicht wiederholen, wenn die Antwort ausbleibt: helloCash hätte sonst zwei Belege.
     */
    async belegAnlegen(b: {
      bezeichnung: string;
      betragCent: number;
      steuersatz: number;
      zahlungsart: Zahlungsart;
      kassierId: number | null;
      text: string;
      test: boolean;
    }): Promise<Beleg> {
      const r = await anfrage<{
        data: { id: number; invoice_number: string | null; gross_total: number };
        output: { link: string | null; qr: string | null } | null;
      }>("POST", "/invoices", {
        items: [
          {
            name: b.bezeichnung,
            quantity: 1,
            price: centZuEuro(b.betragCent),
            tax_rate: b.steuersatz,
          },
        ],
        payment_method: b.zahlungsart,
        ...(b.kassierId ? { cashier_id: b.kassierId } : {}),
        text: b.text,
        output_format: "digital",
        locale: "de_AT",
        test_mode: b.test,
      });
      return {
        id: r.data.id,
        nummer: r.data.invoice_number,
        bruttoCent: euroZuCent(r.data.gross_total),
        // Nur echte Webadressen übernehmen; der Link landet als href in der Oberfläche.
        link: /^https?:\/\//.test(r.output?.link ?? "") ? (r.output?.link ?? null) : null,
        qr: r.output?.qr ?? null,
      };
    },

    /**
     * Parkt einen Beleg mit einer Position, zum Kassieren in der helloCash-App (Tap to Pay).
     * Parken zählt in Österreich schon für das Datenerfassungsprotokoll: nicht wiederholen,
     * wenn die Antwort ausbleibt.
     */
    async parken(b: {
      name: string;
      bezeichnung: string;
      betragCent: number;
      steuersatz: number;
    }): Promise<number> {
      const r = await anfrage<{ data: { id: number } }>("POST", "/parked-invoices", {
        name: b.name,
        items: [
          {
            name: b.bezeichnung,
            quantity: 1,
            price: centZuEuro(b.betragCent),
            tax_rate: b.steuersatz,
          },
        ],
      });
      return r.data.id;
    },

    /** Ob der geparkte Beleg noch offen ist; nach dem Kassieren oder Verwerfen gibt es ihn nicht mehr. */
    async geparktOffen(id: number): Promise<boolean> {
      try {
        await anfrage("GET", `/parked-invoices/${id}`);
        return true;
      } catch (e) {
        if (e instanceof HellocashFehler && e.status === 404) return false;
        throw e;
      }
    },

    /** Verwirft einen geparkten Beleg, etwa wenn doch bar bezahlt wird. Schon weg: kein Fehler. */
    async parkVerwerfen(id: number): Promise<void> {
      try {
        await anfrage("POST", `/parked-invoices/${id}/discard`, {});
      } catch (e) {
        if (!(e instanceof HellocashFehler && e.status === 404)) throw e;
      }
    },

    /**
     * Sucht den Beleg, der aus einem geparkten Beleg wurde: am selben Tag oder danach gebucht,
     * gleicher Betrag, und eine Position trägt die Referenz aus LUMIVA im Namen.
     */
    async belegZuReferenz(s: {
      ab: string;
      betragCent: number;
      referenz: string;
    }): Promise<KassierterBeleg | null> {
      // Live- und Testbelege (die App bucht so, wie die Kasse eingestellt ist), bis zu 1000 je Art.
      const kandidaten: { id: number; gross_total: number }[] = [];
      for (const mode of ["default", "test"]) {
        for (let offset = 0; offset < 1000; offset += 250) {
          const seite = await anfrage<{
            data: { id: number; gross_total: number }[];
            pagination?: { has_more?: boolean };
          }>(
            "GET",
            `/invoices?status=completed&mode=${mode}&from=${s.ab}&limit=250&offset=${offset}`,
          );
          kandidaten.push(...seite.data);
          if (!seite.pagination?.has_more) break;
        }
      }
      for (const kandidat of kandidaten) {
        if (euroZuCent(kandidat.gross_total) !== s.betragCent) continue;
        const { data } = await anfrage<{
          data: {
            id: number;
            invoice_number: string | null;
            items: { name: string }[];
            payment_methods: { name: string }[];
          };
        }>("GET", `/invoices/${kandidat.id}`);
        if (data.items.some((i) => i.name.includes(s.referenz)))
          return {
            id: data.id,
            nummer: data.invoice_number,
            zahlungsart: data.payment_methods[0]?.name ?? "Karte",
          };
      }
      return null;
    },

    async belegStornieren(id: number, s: { kassierId: number | null; grund: string }) {
      await anfrage("POST", `/invoices/${id}/cancellation`, {
        ...(s.kassierId ? { cashier_id: s.kassierId } : {}),
        reason: s.grund,
      });
    },
  };
}

export type HellocashClient = ReturnType<typeof hellocashClient>;
