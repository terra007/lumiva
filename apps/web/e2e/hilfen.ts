import { createHmac } from "node:crypto";
import { test as basis, expect, type Page } from "@playwright/test";

/**
 * Jeder Test als eigener „Rechner“: Better Auth begrenzt Anmeldungen je IP-Adresse
 * (3 in 10 Sekunden), die Tests legen aber viele Konten an.
 */
export const test = basis.extend({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright verlangt hier ein Objektmuster.
  extraHTTPHeaders: async ({}, use) => {
    const zufall = () => Math.floor(Math.random() * 250) + 1;
    await use({ "x-forwarded-for": `10.${zufall()}.${zufall()}.${zufall()}` });
  },
});
export { expect };

export const PASSWORT = "sicheres-passwort-123";

let zaehler = 0;
/** Eindeutige E-Mail je Test, damit sich Tests nicht in die Quere kommen. */
export function neueEmail(): string {
  return `test-${Date.now()}-${++zaehler}@lumiva.test`;
}

/** Schlüssel der Authenticator-App je E-Mail, damit Tests sich wieder anmelden können. */
const geheimnisse = new Map<string, string>();

/** TOTP nach RFC 6238 (SHA-1, 6 Stellen, 30 s), wie jede Authenticator-App. */
export function totp(base32: string, zeit = Date.now()): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const z of base32.replace(/[\s=]/g, "").toUpperCase())
    bits += alphabet.indexOf(z).toString(2).padStart(5, "0");
  const schluessel = Buffer.from(bits.match(/.{8}/g)?.map((b) => Number.parseInt(b, 2)) ?? []);
  const zaehler = Buffer.alloc(8);
  zaehler.writeBigUInt64BE(BigInt(Math.floor(zeit / 30_000)));
  const h = createHmac("sha1", schluessel).update(zaehler).digest();
  const o = (h[h.length - 1] ?? 0) & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** Aktueller Code der Authenticator-App für dieses Konto. */
export function codeFuer(email: string): string {
  const geheimnis = geheimnisse.get(email);
  if (!geheimnis) throw new Error(`Kein Zwei-Faktor-Schlüssel für ${email}`);
  return totp(geheimnis);
}

/** Konto erstellen und die (verpflichtende) Zwei-Faktor-Anmeldung einrichten. Endet beim Anlegen der Praxis. */
export async function registrieren(page: Page, name = "Mag. Maria Muster", email = neueEmail()) {
  await page.goto("/anmelden");
  await page.getByRole("button", { name: "Konto erstellen" }).first().click();
  await page.getByLabel("Name mit Titel").fill(name);
  await page.getByLabel("E-Mail").fill(email);
  await page.getByLabel("Passwort").fill(PASSWORT);
  await page.locator("form").getByRole("button", { name: "Konto erstellen" }).click();
  await zweiFaktorEinrichten(page, email);
  await expect(page).toHaveURL(/\/einrichten$/);
  return email;
}

/** Auf /zwei-faktor: Passwort bestätigen, Schlüssel abtippen, Code eingeben, Codes bestätigen. */
export async function zweiFaktorEinrichten(page: Page, email: string) {
  await expect(page).toHaveURL(/\/zwei-faktor$/);
  await page.getByLabel("Passwort").fill(PASSWORT);
  await page.getByRole("button", { name: "Weiter" }).click();
  const schluessel = (await page.getByTestId("zwei-faktor-schluessel").textContent()) ?? "";
  geheimnisse.set(email, schluessel.replace(/\s/g, ""));
  await page.getByLabel("Code aus der App").fill(codeFuer(email));
  await page.getByRole("button", { name: "Bestätigen" }).click();
  await expect(page.getByRole("list", { name: "Wiederherstellungscodes" })).toBeVisible();
  await page.getByRole("button", { name: "Codes sind gesichert, weiter" }).click();
}

/** Anmelden mit Passwort und Code aus der Authenticator-App. */
export async function anmelden(page: Page, email: string, passwort = PASSWORT) {
  await page.goto("/anmelden");
  await page.getByLabel("E-Mail").fill(email);
  await page.getByLabel("Passwort").fill(passwort);
  await page.locator("form").getByRole("button", { name: "Anmelden" }).click();
  await page.getByLabel("Code aus der App").fill(codeFuer(email));
  await page.getByRole("button", { name: "Bestätigen" }).click();
  await expect(page).toHaveURL(/\/$/);
}

export async function praxisAnlegen(page: Page, name = "Praxis Muster") {
  await page.getByLabel("Name der Praxis").fill(name);
  await page.getByLabel("Straße und Hausnummer").fill("Musterstraße 1");
  await page.getByLabel(/^PLZ/).fill("1010");
  await page.getByLabel(/^Ort\b/).fill("Wien");
  await page.getByLabel("IBAN").fill("AT61 1904 3002 3457 3201");
  await page.getByRole("button", { name: "Praxis anlegen" }).click();
  await expect(page).toHaveURL(/\/$/);
}

/** Neues Konto mit Praxis, angemeldet. */
export async function neuePraxis(page: Page) {
  const email = await registrieren(page);
  await praxisAnlegen(page);
  return email;
}

export async function patientAnlegen(page: Page, vorname = "Anna", nachname = "Berger") {
  await page.goto("/patienten/neu");
  await page.getByLabel("Vorname").fill(vorname);
  await page.getByLabel("Nachname").fill(nachname);
  await page.getByLabel("Geburtsdatum").fill("1988-04-12");
  await page.getByLabel("Sozialversicherungsnummer").fill("1237 010180");
  await page.getByLabel("Straße und Hausnummer").fill("Testgasse 2");
  await page.getByLabel(/^PLZ/).fill("1020");
  await page.getByLabel(/^Ort\b/).fill("Wien");
  await page.getByRole("button", { name: "Anlegen" }).click();
  await expect(page).toHaveURL(/\/patienten\/[0-9a-f-]{36}$/);
  return page.url().split("/").pop() ?? "";
}

/** Ein Patient mit einem Termin heute um 09:00, damit die Seiten etwas zu zeigen haben. */
export async function patientMitTermin(page: Page) {
  const patientId = await patientAnlegen(page);
  await page.goto(`/kalender?patient=${patientId}`);
  await page.getByRole("button", { name: "Termin anlegen" }).click();
  await expect(page.getByRole("link", { name: /09:00/ }).first()).toBeVisible();
  return patientId;
}

/** Termin heute um 09:00 anlegen und als erledigt vermerken. */
export async function erledigteSitzung(page: Page, patientId: string, name = "Anna Berger") {
  await page.goto(`/kalender?patient=${patientId}`);
  await page.getByRole("button", { name: "Termin anlegen" }).click();
  const termin = page.getByRole("link", { name: new RegExp(`09:00 ${name}`) }).first();
  await expect(termin).toBeVisible();
  await termin.click();
  await page.getByRole("button", { name: "Sitzung beendet", exact: true }).click();
  await expect(page.locator("aside").getByText("Sitzung beendet").first()).toBeVisible();
}

export async function dokuMitDiagnose(page: Page, patientId: string, text = "Erstgespräch") {
  await page.goto(`/patienten/${patientId}`);
  const icd = page.getByRole("combobox", { name: "Diagnosen (ICD-10)" });
  await icd.fill("F32.1");
  await icd.press("Enter");
  await expect(page.getByRole("button", { name: "F32.1 entfernen" })).toBeVisible();
  await page.getByLabel("Eintrag", { exact: true }).fill(text);
  await page.getByRole("button", { name: "Eintrag speichern" }).click();
  await expect(page.locator("ol p").getByText(text)).toBeVisible();
}

export async function honorarnoteAusstellen(page: Page, patientId: string) {
  await page.goto(`/patienten/${patientId}`);
  // Eine Note je Sitzung: Knopf in der Zeile der Sitzung.
  await page
    .getByRole("button", { name: /^Honorarnote für .* ausstellen$/ })
    .first()
    .click();
  await expect(page.getByText("Keine offenen Sitzungen zum Abrechnen.")).toBeVisible();
  const nummer = page.getByRole("link", { name: /^\d{4}-\d{4}$/ }).first();
  return (await nummer.textContent()) ?? "";
}
