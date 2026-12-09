/**
 * Nachgebaute helloCash-API v2 für die Ende-zu-Ende-Tests (https://myhellocash.com/docs/api).
 * Antwortet nur auf das Token „hc_test“ und merkt sich alle Anfragen; GET /_anfragen liefert sie,
 * damit Tests prüfen können, dass keine Namen oder Diagnosen hinausgehen.
 */
import { createServer } from "node:http";

const port = Number(process.argv[2] ?? 3101);
const anfragen = [];
const belege = new Map();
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
  const body = roh ? JSON.parse(roh) : undefined;
  anfragen.push({ methode: req.method, pfad: url.pathname, body });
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
