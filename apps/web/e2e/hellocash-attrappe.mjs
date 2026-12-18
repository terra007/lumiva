/**
 * Nachgebaute helloCash-API v2 für die Ende-zu-Ende-Tests (https://myhellocash.com/docs/api).
 * Antwortet nur auf das Token „hc_test“ und merkt sich alle Anfragen; GET /_anfragen liefert sie,
 * damit Tests prüfen können, dass keine Namen oder Diagnosen hinausgehen.
 * POST /_app-kassieren spielt die helloCash-App nach: kassiert den zuletzt geparkten Beleg mit
 * Tap to Pay.
 *
 * Unter /mollie liegt eine nachgebaute Mollie-API v2 (Schlüssel „test_mollie“) mit einem Handy
 * als Gerät; POST /_mollie-bezahlt spielt die Mollie-App nach (letzte Zahlung bezahlt).
 */
import { createServer } from "node:http";

const port = Number(process.argv[2] ?? 3101);
const anfragen = [];
const belege = new Map();
const geparkt = new Map();
const mollie = new Map();
let naechsteId = 1000;

createServer(async (req, res) => {
  let roh = "";
  for await (const teil of req) roh += teil;
  const url = new URL(req.url ?? "/", `http://localhost:${port}`);
  const json = (status, daten) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(daten));
  };
  if (url.pathname === "/_anfragen") return json(200, anfragen);
  if (url.pathname === "/_app-kassieren") {
    const [id, g] = [...geparkt].at(-1) ?? [];
    if (!g) return json(404, { error: { code: "not_found" } });
    geparkt.delete(id);
    const belegId = naechsteId++;
    const brutto = g.items.reduce((s, p) => s + p.price * p.quantity, 0);
    belege.set(belegId, {
      status: "completed",
      gross_total: brutto,
      items: g.items.map((i) => ({ name: i.name })),
      payment_methods: [{ name: "Mollie Tap to Pay", total: brutto }],
    });
    return json(200, { id: belegId });
  }
  if (url.pathname === "/_mollie-bezahlt") {
    const z = [...mollie.values()].at(-1);
    if (!z) return json(404, {});
    z.status = "paid";
    z.details = { cardFunding: "debit" };
    return json(200, { id: z.id });
  }
  const body = roh ? JSON.parse(roh) : undefined;
  anfragen.push({ methode: req.method, pfad: url.pathname, body });
  if (url.pathname.startsWith("/mollie/")) {
    if (req.headers.authorization !== "Bearer test_mollie")
      return json(401, { status: 401, title: "Unauthorized Request" });
    if (req.method === "GET" && url.pathname === "/mollie/v2/terminals")
      return json(200, {
        _embedded: {
          terminals: [{ id: "term_handy", description: "iPhone Praxis", status: "active" }],
        },
      });
    if (req.method === "POST" && url.pathname === "/mollie/v2/payments") {
      const id = `tr_${naechsteId++}`;
      mollie.set(id, { id, status: "open", ...body });
      return json(201, mollie.get(id));
    }
    const zahlung = url.pathname.match(/^\/mollie\/v2\/payments\/(tr_\d+)$/);
    if (zahlung && mollie.has(zahlung[1])) {
      const z = mollie.get(zahlung[1]);
      if (req.method === "DELETE") z.status = "canceled";
      return json(200, z);
    }
    return json(404, { status: 404, title: "Not Found" });
  }
  if (req.headers.authorization !== "Bearer hc_test")
    return json(401, { error: { code: "unauthenticated", message: "Unauthenticated." } });
  if (req.method === "GET" && url.pathname === "/employees")
    return json(200, { data: [{ id: 7, name: "Empfang", rank: 1, updated_at: "2026-01-01" }] });
  if (req.method === "GET" && url.pathname === "/tax-rates")
    return json(200, {
      data: [0, 10, 20].map((satz, i) => ({
        id: i + 1,
        tax_rate: satz,
        is_custom: false,
        is_default: satz === 20,
        status: "active",
        sort: i,
      })),
    });
  if (req.method === "POST" && url.pathname === "/parked-invoices") {
    const id = naechsteId++;
    geparkt.set(id, { name: body.name, items: body.items });
    return json(201, { data: { id, name: body.name, positions_count: body.items.length } });
  }
  const park = url.pathname.match(/^\/parked-invoices\/(\d+)(\/discard)?$/);
  if (park) {
    const id = Number(park[1]);
    if (!geparkt.has(id))
      return json(404, { error: { code: "not_found", message: "Parked invoice not found" } });
    if (park[2]) geparkt.delete(id);
    return json(200, { data: { id, name: geparkt.get(id)?.name } });
  }
  if (req.method === "GET" && url.pathname === "/invoices")
    return json(200, {
      data: [...belege]
        .filter(([, b]) => b.gross_total !== undefined)
        .map(([id, b]) => ({ id, gross_total: b.gross_total, status: b.status })),
    });
  const einzeln = url.pathname.match(/^\/invoices\/(\d+)$/);
  if (req.method === "GET" && einzeln && belege.has(Number(einzeln[1])))
    return json(200, {
      data: {
        id: Number(einzeln[1]),
        invoice_number: `T-${einzeln[1]}`,
        ...belege.get(Number(einzeln[1])),
      },
    });
  if (req.method === "POST" && url.pathname === "/invoices") {
    const id = naechsteId++;
    const brutto = body.items.reduce((s, p) => s + p.price * p.quantity, 0);
    belege.set(id, { status: "completed" });
    return json(201, {
      data: {
        id,
        invoice_number: `T-${id}`,
        status: "completed",
        mode: body.test_mode ? "test" : "default",
        gross_total: brutto,
        payment_methods: [{ name: body.payment_method, total: brutto }],
      },
      output: {
        link: `http://localhost:${port}/beleg/${id}`,
        qr: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=",
        text: null,
      },
    });
  }
  const storno = url.pathname.match(/^\/invoices\/(\d+)\/cancellation$/);
  if (req.method === "POST" && storno && belege.has(Number(storno[1]))) {
    belege.set(Number(storno[1]), { status: "cancelled" });
    return json(201, { data: { id: Number(storno[1]), status: "cancelled" } });
  }
  return json(404, { error: { code: "not_found", message: "Not found." } });
}).listen(port);
