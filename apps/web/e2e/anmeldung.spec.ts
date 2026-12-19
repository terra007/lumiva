import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import {
  anmelden,
  codeFuer,
  expect,
  neueEmail,
  PASSWORT,
  praxisAnlegen,
  registrieren,
  test,
} from "./hilfen";

test("ohne Anmeldung geht es zur Anmeldeseite", async ({ page }) => {
  await page.goto("/patienten");
  await expect(page).toHaveURL(/\/anmelden$/);
  await expect(page.getByText("Klarheit für deine Praxis.")).toBeVisible();
});

test("ohne Zwei-Faktor-Anmeldung geht es nur zum Einrichten", async ({ page }) => {
  await page.goto("/anmelden");
  await page.getByRole("button", { name: "Konto erstellen" }).first().click();
  await page.getByLabel("Name mit Titel").fill("Mag. Ohne Zweitfaktor");
  await page.getByLabel("E-Mail").fill(neueEmail());
  await page.getByLabel("Passwort").fill(PASSWORT);
  await page.locator("form").getByRole("button", { name: "Konto erstellen" }).click();
  await expect(page).toHaveURL(/\/zwei-faktor$/);
  for (const pfad of ["/", "/patienten", "/einrichten", "/einstellungen"]) {
    await page.goto(pfad);
    await expect(page, pfad).toHaveURL(/\/zwei-faktor$/);
  }
  const api = await page.request.get("/api/trpc/praxis.einstellungen");
  expect(api.status()).toBe(403);
});

test("Konto erstellen, Praxis anlegen, abmelden und mit Code wieder anmelden", async ({ page }) => {
  const email = await registrieren(page, "Mag. Lena Test");
  await expect(page.getByRole("heading", { name: "Willkommen, Mag. Lena Test" })).toBeVisible();
  await praxisAnlegen(page, "Praxis Test");
  await expect(page.getByText("Praxis Test · Inhaber")).toBeVisible();

  await page.getByRole("button", { name: "Abmelden" }).click();
  await expect(page).toHaveURL(/\/anmelden$/);

  await page.getByLabel("E-Mail").fill(email);
  await page.getByLabel("Passwort").fill("falsches-passwort-1");
  await page.locator("form").getByRole("button", { name: "Anmelden" }).click();
  await expect(page.locator("p[role=alert]")).toHaveText("E-Mail oder Passwort stimmt nicht.");

  // Das richtige Passwort allein reicht nicht: Erst der Code öffnet die Praxis.
  await page.getByLabel("Passwort").fill(PASSWORT);
  await page.locator("form").getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByRole("heading", { name: "Zwei-Faktor-Anmeldung" })).toBeVisible();
  await page.goto("/patienten");
  await expect(page).toHaveURL(/\/anmelden$/);

  await anmelden(page, email);
  await expect(page.getByText("Praxis Test · Inhaber")).toBeVisible();
});

test("Face ID einrichten und damit ohne Passwort und Code anmelden", async ({ page }) => {
  // Chromium spielt ein Gerät mit Face ID nach (WebAuthn-Domain der DevTools).
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  // Noch nicht eingerichtet: kein Face-ID-Knopf (sonst fragt iOS nach einem Passkey von einem
  // anderen Gerät) und kein Hinweis dazu.
  await page.goto("/anmelden");
  await expect(page.getByText("Face ID richtest du")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Mit Face ID anmelden" })).toHaveCount(0);

  await registrieren(page, "Mag. Face Test");
  await praxisAnlegen(page, "Praxis Face");
  await page.goto("/einstellungen");
  await page.getByRole("button", { name: "Face ID auf diesem Gerät einrichten" }).click();
  await expect(page.getByText("Eingerichtet. Beim nächsten Mal")).toBeVisible();
  await expect(page.getByRole("list", { name: "Eingerichtete Geräte" }).locator("li")).toHaveCount(
    1,
  );

  await page.getByRole("button", { name: "Abmelden" }).click();
  await expect(page).toHaveURL(/\/anmelden$/);
  // Der Passkey im E-Mail-Feld (Autofill) kann schon vor dem Klick anmelden, weil das virtuelle
  // Gerät sofort bestätigt; dann ist der Knopf weg. Beides ist eine Anmeldung mit Face ID.
  await Promise.race([
    page.waitForURL(/\/$/),
    page
      .getByRole("button", { name: "Mit Face ID anmelden" })
      .click()
      .catch(() => {}),
  ]);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText("Praxis Face · Inhaber")).toBeVisible();
});

test("Passwort vergessen: Link per E-Mail, neues Passwort, Anmeldung mit Code", async ({
  page,
}) => {
  const email = await registrieren(page);
  await praxisAnlegen(page);
  await page.context().clearCookies();

  await page.goto("/anmelden");
  await page.getByRole("link", { name: "Passwort vergessen?" }).click();
  // Sonst landet die E-Mail noch im Feld der Anmeldeseite.
  await expect(page.getByRole("heading", { name: "Passwort vergessen" })).toBeVisible();
  await page.getByLabel("E-Mail").fill(email);
  await page.getByRole("button", { name: "Link senden" }).click();
  await expect(page.getByText("Wenn es zu dieser E-Mail ein Konto gibt")).toBeVisible();

  // Die Testumgebung legt Mails als Dateien ab (LUMIVA_MAIL_ORDNER).
  const ordner = path.join(process.env.LUMIVA_E2E_DATEN ?? "", "mails");
  let link = "";
  await expect(async () => {
    for (const datei of await readdir(ordner)) {
      const text = await readFile(path.join(ordner, datei), "utf8");
      if (text.includes(`An: ${email}`)) link = text.match(/https?:\/\/\S+/)?.[0] ?? "";
    }
    expect(link).not.toBe("");
  }).toPass();

  await page.goto(link);
  await expect(page).toHaveURL(/\/passwort-neu\?token=/);
  await page.getByLabel("Neues Passwort").fill("ganz-neues-passwort-1");
  await page.getByLabel("Noch einmal").fill("ganz-neues-passwort-1");
  await page.getByRole("button", { name: "Passwort speichern" }).click();
  await expect(page.getByText("Dein Passwort ist geändert.")).toBeVisible();

  // Der Link gilt nur einmal.
  await page.goto(link);
  await expect(page.getByRole("heading", { name: "Link nicht mehr gültig" })).toBeVisible();

  await anmelden(page, email, "ganz-neues-passwort-1");
  expect(codeFuer(email)).toMatch(/^\d{6}$/);
});

test("doppelte Registrierung wird abgelehnt", async ({ page, browser }) => {
  const email = await registrieren(page);
  const neu = await (await browser.newContext()).newPage();
  await neu.goto("/anmelden");
  await neu.getByRole("button", { name: "Konto erstellen" }).first().click();
  await neu.getByLabel("Name mit Titel").fill("Jemand");
  await neu.getByLabel("E-Mail").fill(email);
  await neu.getByLabel("Passwort").fill(PASSWORT);
  await neu.locator("form").getByRole("button", { name: "Konto erstellen" }).click();
  await expect(neu.locator("p[role=alert]")).toContainText("schon ein Konto");
});
