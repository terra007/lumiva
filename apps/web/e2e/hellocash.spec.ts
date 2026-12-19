import type { Page } from "@playwright/test";
import {
  dokuMitDiagnose,
  erledigteSitzung,
  expect,
  honorarnoteAusstellen,
  neuePraxis,
  patientAnlegen,
  test,
} from "./hilfen";

/** Die nachgebaute helloCash-API läuft neben dem Testserver (playwright.config.ts). */
const HELLOCASH = `http://localhost:${Number(process.env.LUMIVA_E2E_PORT ?? 3100) + 1}`;

async function anfragenAnHellocash(): Promise<{ methode: string; pfad: string; body: unknown }[]> {
  return (await fetch(`${HELLOCASH}/_anfragen`)).json();
}

async function kasseEinrichten(page: Page) {
  await page.goto("/einstellungen");
  await page.getByLabel("API-Token").fill("hc_test");
  await page.getByRole("button", { name: "Speichern und prüfen" }).click();
  await expect(page.getByRole("button", { name: "helloCash trennen" })).toBeVisible();
  // Jetzt kennt LUMIVA die Mitarbeiter aus helloCash.
  await page.getByLabel("Kassier").selectOption({ label: "Empfang" });
  // Jetzt steht darunter auch Mollie mit eigenem Knopf.
  await page
    .locator("section", { hasText: "Registrierkasse helloCash" })
    .getByRole("button", { name: "Speichern und prüfen" })
    .click();
  await expect(page.getByLabel("Kassier")).toHaveValue("7");
}

test("helloCash: falsches Token wird beim Einrichten abgelehnt", async ({ page }) => {
  await neuePraxis(page);
  await page.goto("/einstellungen");
  await page.getByLabel("API-Token").fill("falsch");
  await page.getByRole("button", { name: "Speichern und prüfen" }).click();
  await expect(page.getByText(/Token ist ungültig/)).toBeVisible();
  await expect(page.getByRole("button", { name: "helloCash trennen" })).toHaveCount(0);
});

test("helloCash: Honorarnote bar kassieren, Beleg zeigen, mit der Note stornieren", async ({
  page,
}) => {
  await neuePraxis(page);
  await kasseEinrichten(page);
  const patientId = await patientAnlegen(page);
  await dokuMitDiagnose(page, patientId);
  await erledigteSitzung(page, patientId);
  const nummer = await honorarnoteAusstellen(page, patientId);

  await page.goto("/honorarnoten");
  const zeile = page.getByRole("row", { name: new RegExp(nummer) });
  await zeile.getByRole("button", { name: /^Kassieren € 90,00/ }).click();
  const fenster = page.getByRole("dialog", { name: "Kassieren" });
  await fenster.getByRole("button", { name: "Bar" }).click();
  await expect(fenster.getByText(/Bezahlt \(Bar\), Beleg T-\d+/)).toBeVisible();
  await expect(fenster.getByRole("img", { name: "QR-Code zum digitalen Beleg" })).toBeVisible();
  await expect(fenster.getByRole("link", { name: "den Beleg als Link" })).toHaveAttribute(
    "href",
    new RegExp(`^${HELLOCASH}/beleg/\\d+$`),
  );
  await fenster.getByRole("button", { name: "Fertig" }).click();
  await expect(fenster).toHaveCount(0);
  await expect(zeile.locator(".abzeichen", { hasText: "Bezahlt" })).toBeVisible();

  const beleg = (await anfragenAnHellocash()).filter((a) => a.pfad === "/invoices").at(-1);
  expect(beleg?.body).toMatchObject({
    items: [{ name: `Honorar lt. Honorarnote ${nummer}`, quantity: 1, price: 90, tax_rate: 0 }],
    payment_method: "Bar",
    cashier_id: 7,
  });
  // Keine Namen oder Diagnosen an helloCash.
  expect(JSON.stringify(await anfragenAnHellocash())).not.toMatch(/Anna|Berger|F32/);

  page.once("dialog", (d) => d.accept());
  await zeile.getByRole("button", { name: "Stornieren" }).click();
  await expect(zeile.locator(".abzeichen", { hasText: "Storniert" })).toBeVisible();
  const storno = (await anfragenAnHellocash()).filter((a) => a.pfad.endsWith("/cancellation"));
  expect(storno.at(-1)?.body).toMatchObject({ reason: `Storno Honorarnote ${nummer}` });
});

test("helloCash: Sitzung gleich danach bar kassieren", async ({ page }) => {
  await neuePraxis(page);
  await kasseEinrichten(page);
  const patientId = await patientAnlegen(page);
  await dokuMitDiagnose(page, patientId);
  await erledigteSitzung(page, patientId);

  await page.goto(`/patienten/${patientId}`);
  const termine = page.locator("section", { has: page.getByRole("heading", { name: "Termine" }) });
  await termine.getByRole("button", { name: /^Kassieren € 90,00/ }).click();
  const fenster = page.getByRole("dialog", { name: "Kassieren" });
  await fenster.getByRole("button", { name: "Bar" }).click();
  await expect(fenster.getByText(/Bezahlt \(Bar\)/)).toBeVisible();
  await fenster.getByRole("button", { name: "Fertig" }).click();
  await expect(termine.locator(".abzeichen", { hasText: "Bezahlt" })).toBeVisible();
  await expect(termine.getByRole("button", { name: /^Kassieren/ })).toHaveCount(0);

  // Die Honorarnote über die bezahlte Sitzung ist gleich bezahlt.
  const nummer = await honorarnoteAusstellen(page, patientId);
  await page.goto("/honorarnoten");
  const zeile = page.getByRole("row", { name: new RegExp(nummer) });
  await expect(zeile.locator(".abzeichen", { hasText: "Bezahlt" })).toBeVisible();
});

test("helloCash: nach „Sitzung beendet“ mit Tap to Pay kassieren oder später bezahlen", async ({
  page,
}) => {
  await neuePraxis(page);
  await kasseEinrichten(page);
  await patientAnlegen(page, "Clara", "Moser");
  await patientAnlegen(page, "Paul", "Huber");
  // Zwei Sitzungen heute, damit sie in der Übersicht stehen.
  const heute = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Vienna" }).format(new Date());
  for (const [uhrzeit, patient] of [
    ["00:00", "Moser, Clara"],
    ["01:00", "Huber, Paul"],
  ]) {
    await page.goto(`/kalender?am=${heute}&datum=${heute}&uhrzeit=${uhrzeit}`);
    const formular = page.locator("#neuer-termin");
    await formular.getByLabel("Patient").selectOption({ label: patient });
    await formular.getByRole("button", { name: "Termin anlegen" }).click();
    const name = patient.split(", ").reverse().join(" ");
    await expect(page.getByRole("link", { name: new RegExp(`${uhrzeit} ${name}`) })).toBeVisible();
  }

  await page.goto("/");
  const clara = page.getByRole("listitem").filter({ hasText: "Clara Moser" });
  await clara.getByRole("button", { name: "Sitzung beendet" }).click();
  const fenster = page.getByRole("dialog", { name: "Kassieren" });
  await expect(fenster.getByRole("heading", { name: "Wie wird bezahlt?" })).toBeVisible();
  await fenster.getByRole("button", { name: "Karte · Tap to Pay" }).click();
  await expect(fenster.getByText(/unter Geparkt „Sitzung \d\d\.\d\d\. 00:00 · LV-/)).toBeVisible();
  await expect(fenster.getByRole("link", { name: "helloCash öffnen" })).toBeVisible();
  await expect(fenster.getByText("Warte auf die Zahlung in helloCash …")).toBeVisible();

  // In der helloCash-App mit Tap to Pay kassiert: LUMIVA merkt es von selbst.
  await fetch(`${HELLOCASH}/_app-kassieren`, { method: "POST" });
  await expect(fenster.getByText(/Bezahlt \(Mollie Tap to Pay\), Beleg T-\d+/)).toBeVisible({
    timeout: 15_000,
  });
  await fenster.getByRole("button", { name: "Fertig" }).click();
  await expect(clara.locator(".abzeichen", { hasText: "Bezahlt" })).toBeVisible();
  await expect(clara.getByRole("button", { name: /Kassieren|Sitzung beendet/ })).toHaveCount(0);

  const park = (await anfragenAnHellocash()).filter((a) => a.pfad === "/parked-invoices").at(-1);
  expect(park?.body).toMatchObject({
    items: [{ quantity: 1, price: 90, tax_rate: 0 }],
  });
  expect(JSON.stringify(await anfragenAnHellocash())).not.toMatch(/Clara|Moser|Paul|Huber/);

  // Später bezahlen: Die Sitzung ist erledigt und bleibt zum Kassieren offen.
  const paul = page.getByRole("listitem").filter({ hasText: "Paul Huber" });
  await paul.getByRole("button", { name: "Sitzung beendet" }).click();
  await fenster.getByRole("button", { name: "Später bezahlen" }).click();
  await expect(fenster).toHaveCount(0);
  await expect(paul.getByRole("button", { name: "Kassieren € 90,00" })).toBeVisible();
  await paul.getByRole("button", { name: "Kassieren € 90,00" }).click();
  // Preis laut Sitzungsart, beim Kassieren geändert: gilt für Beleg und Sitzung.
  const betrag = fenster.getByLabel("Betrag in €");
  await expect(betrag).toHaveValue("90,00");
  await betrag.fill("abc");
  await expect(fenster.getByRole("button", { name: "Bar" })).toBeDisabled();
  await betrag.fill("70");
  await expect(fenster.getByText("Statt € 90,00 laut Sitzungsart")).toBeVisible();
  await fenster.getByRole("button", { name: "Bar" }).click();
  await expect(fenster.getByText(/Bezahlt \(Bar\)/)).toBeVisible();
  const beleg = (await anfragenAnHellocash()).filter((a) => a.pfad === "/invoices").at(-1);
  expect(beleg?.body).toMatchObject({ items: [{ price: 70 }] });
});

test("Mollie: nach „Sitzung beendet“ erscheint die Zahlung gleich in der Mollie-App", async ({
  page,
}) => {
  await neuePraxis(page);
  await kasseEinrichten(page);
  await page.goto("/einstellungen");
  const bereich = page.locator("section", { hasText: "Tap to Pay mit Mollie" });
  await bereich.getByLabel("Mollie-API-Schlüssel").fill("test_mollie");
  await bereich.getByRole("button", { name: "Speichern und prüfen" }).click();
  // Nur ein Gerät: gleich gewählt.
  await expect(bereich.getByLabel("Gerät für Tap to Pay")).toHaveValue("term_handy");
  await expect(bereich.getByText("Test-Schlüssel: Es wird nicht wirklich abgebucht")).toBeVisible();

  await patientAnlegen(page, "Lena", "Gruber");
  const heute = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Vienna" }).format(new Date());
  await page.goto(`/kalender?am=${heute}&datum=${heute}&uhrzeit=00:00`);
  const formular = page.locator("#neuer-termin");
  await formular.getByLabel("Patient").selectOption({ label: "Gruber, Lena" });
  await formular.getByRole("button", { name: "Termin anlegen" }).click();
  await expect(page.getByRole("link", { name: /00:00 Lena Gruber/ })).toBeVisible();

  await page.goto("/");
  const lena = page.getByRole("listitem").filter({ hasText: "Lena Gruber" });
  await lena.getByRole("button", { name: "Sitzung beendet" }).click();
  const fenster = page.getByRole("dialog", { name: "Kassieren" });
  await fenster.getByRole("button", { name: "Karte · Tap to Pay" }).click();
  await expect(
    fenster.getByText(/Der Betrag ist in der Mollie-App auf „iPhone Praxis“/),
  ).toBeVisible();
  await expect(fenster.getByRole("link", { name: "helloCash öffnen" })).toHaveCount(0);

  const zahlung = (await anfragenAnHellocash())
    .filter((a) => a.pfad === "/mollie/v2/payments")
    .at(-1);
  expect(zahlung?.body).toMatchObject({
    amount: { currency: "EUR", value: "90.00" },
    method: "pointofsale",
    terminalId: "term_handy",
  });

  // Am Handy bezahlt: LUMIVA bucht den Beleg in helloCash.
  await fetch(`${HELLOCASH}/_mollie-bezahlt`, { method: "POST" });
  await expect(fenster.getByText(/Bezahlt \(Bankomat\), Beleg T-\d+/)).toBeVisible({
    timeout: 15_000,
  });
  const beleg = (await anfragenAnHellocash())
    .filter((a) => a.pfad === "/invoices" && a.methode === "POST")
    .at(-1);
  expect(beleg?.body).toMatchObject({ payment_method: "Bankomat", test_mode: true });
  expect(JSON.stringify(await anfragenAnHellocash())).not.toMatch(/Lena|Gruber/);
  await fenster.getByRole("button", { name: "Fertig" }).click();
  await expect(lena.locator(".abzeichen", { hasText: "Bezahlt" })).toBeVisible();
});
