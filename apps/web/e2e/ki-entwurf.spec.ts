import { expect, test } from "./hilfen";

// Herkunftsprüfung der Diktat-Route: eigene Seite, freigegebene Herkünfte (Expo-Webvorschau,
// LUMIVA_HERKUENFTE, Standard http://localhost:8081) und die native App mit eigenem Kopf.
const ROUTE = "/api/ki/entwurf";
const VORSCHAU = "http://localhost:8081";

function aufnahme() {
  return {
    audio: { name: "a.webm", mimeType: "audio/webm", buffer: Buffer.from("x") },
    patientId: "00000000-0000-0000-0000-000000000000",
  };
}

test("fremde Herkunft wird abgelehnt", async ({ request }) => {
  const antwort = await request.post(ROUTE, {
    headers: { origin: "https://fremd.example" },
    multipart: aufnahme(),
  });
  expect(antwort.status()).toBe(403);
  expect(antwort.headers()["access-control-allow-origin"]).toBeUndefined();
});

test("ohne Origin nur mit dem Kopf der App", async ({ request }) => {
  const ohne = await request.post(ROUTE, { multipart: aufnahme() });
  expect(ohne.status()).toBe(403);
  // Mit Kopf ist die Herkunft in Ordnung; ohne Anmeldung kommt dann 401.
  const mit = await request.post(ROUTE, {
    headers: { "x-lumiva-app": "1" },
    multipart: aufnahme(),
  });
  expect(mit.status()).toBe(401);
});

test("Expo-Webvorschau bekommt CORS-Köpfe", async ({ request }) => {
  const vorab = await request.fetch(ROUTE, {
    method: "OPTIONS",
    headers: { origin: VORSCHAU, "access-control-request-method": "POST" },
  });
  expect(vorab.status()).toBe(204);
  expect(vorab.headers()["access-control-allow-origin"]).toBe(VORSCHAU);
  expect(vorab.headers()["access-control-allow-credentials"]).toBe("true");

  const fremd = await request.fetch(ROUTE, {
    method: "OPTIONS",
    headers: { origin: "https://fremd.example", "access-control-request-method": "POST" },
  });
  expect(fremd.status()).toBe(403);

  const antwort = await request.post(ROUTE, {
    headers: { origin: VORSCHAU },
    multipart: aufnahme(),
  });
  expect(antwort.status()).toBe(401);
  expect(antwort.headers()["access-control-allow-origin"]).toBe(VORSCHAU);
});

test("Aufgaben-Diktat: gleiche Herkunftsprüfung, nur mit Anmeldung", async ({ request }) => {
  const multipart = { audio: aufnahme().audio };
  const fremd = await request.post("/api/ki/aufgaben", {
    headers: { origin: "https://fremd.example" },
    multipart,
  });
  expect(fremd.status()).toBe(403);
  const app = await request.post("/api/ki/aufgaben", {
    headers: { "x-lumiva-app": "1" },
    multipart,
  });
  expect(app.status()).toBe(401);
});
