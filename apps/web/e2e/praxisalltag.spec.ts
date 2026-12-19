import {
  dokuMitDiagnose,
  erledigteSitzung,
  expect,
  honorarnoteAusstellen,
  neuePraxis,
  patientAnlegen,
  test,
} from "./hilfen";

test("Patientin, Sitzung, Dokumentation und Honorarnote", async ({ page }) => {
  await neuePraxis(page);
  const patientId = await patientAnlegen(page);
  await expect(page.getByRole("heading", { name: "Anna Berger" })).toBeVisible();

  await erledigteSitzung(page, patientId);

  await dokuMitDiagnose(page, patientId);
  const nummer = await honorarnoteAusstellen(page, patientId);
  expect(nummer).toMatch(/^\d{4}-0001$/);

  // PDF der Honorarnote.
  const pdf = await page.request.get(
    (await page.getByRole("link", { name: nummer, exact: true }).getAttribute("href")) ?? "",
  );
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  expect((await pdf.body()).subarray(0, 4).toString()).toBe("%PDF");

  // Liste der Honorarnoten: offen, bezahlt nur über die Kasse (Karte oder bar), storniert.
  await page.goto("/honorarnoten");
  const zeile = page.getByRole("row", { name: new RegExp(nummer) });
  await expect(zeile.locator(".abzeichen", { hasText: "Offen" })).toBeVisible();
  await expect(zeile.getByRole("button", { name: "Bezahlt" })).toHaveCount(0);
  page.once("dialog", (d) => d.accept());
  await zeile.getByRole("button", { name: "Stornieren" }).click();
  await expect(zeile.locator(".abzeichen", { hasText: "Storniert" })).toBeVisible();

  // Nach dem Storno ist die Sitzung wieder abrechenbar.
  await page.reload();
  await expect(page.getByRole("region", { name: "Abrechenbar: Anna Berger" })).toBeVisible();
  await page.goto(`/patienten/${patientId}`);
  await expect(
    page.getByRole("button", { name: /^Honorarnote für .* ausstellen$/ }).first(),
  ).toBeVisible();
});

test("Honorarnote gleich nach „Sitzung beendet“ im Kalender ausstellen", async ({ page }) => {
  await neuePraxis(page);
  const patientId = await patientAnlegen(page, "Clara", "Steiner");
  await erledigteSitzung(page, patientId, "Clara Steiner");
  const termin = page.locator("aside");
  await termin.getByRole("button", { name: "Honorarnote ausstellen" }).click();
  const note = termin.getByRole("link", { name: /^Honorarnote \d{4}-0001$/ });
  await expect(note).toBeVisible();
  // Kein zweites Mal für dieselbe Sitzung.
  await expect(termin.getByRole("button", { name: "Honorarnote ausstellen" })).toHaveCount(0);
  const pdf = await page.request.get((await note.getAttribute("href")) ?? "");
  expect(pdf.status()).toBe(200);
  expect((await pdf.body()).subarray(0, 4).toString()).toBe("%PDF");
});

test("Dokumentation löschen und aus dem Papierkorb wiederherstellen", async ({ page }) => {
  await neuePraxis(page);
  const patientId = await patientAnlegen(page, "Ben", "Huber");
  await dokuMitDiagnose(page, patientId, "Eintrag zum Löschen");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Eintrag löschen" }).click();
  await expect(page.getByText("Noch keine Einträge.")).toBeVisible();
  await page.getByRole("link", { name: /Papierkorb/ }).click();
  await expect(page.getByText("Eintrag zum Löschen")).toBeVisible();
  await page.getByRole("button", { name: "Wiederherstellen" }).click();
  await expect(page.getByText("Der Papierkorb ist leer.")).toBeVisible();
});

test("Eintrag mit dem Bleistift bearbeiten", async ({ page }) => {
  await neuePraxis(page);
  const patientId = await patientAnlegen(page, "Clara", "Moser");
  await dokuMitDiagnose(page, patientId, "Erste Fassung");
  await page.getByRole("button", { name: "Eintrag bearbeiten" }).click();
  await page.getByLabel("Text des Eintrags").fill("Korrigierte Fassung");
  await page.locator("ol").getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.locator("ol p").getByText("Korrigierte Fassung")).toBeVisible();
  await expect(page.getByText(/geändert/)).toBeVisible();
  await page.reload();
  await expect(page.locator("ol p").getByText("Korrigierte Fassung")).toBeVisible();
  await expect(page.getByText("Erste Fassung")).toHaveCount(0);
});

test("Aufgaben anlegen und erledigen", async ({ page }) => {
  await neuePraxis(page);
  await page.goto("/aufgaben");
  await page.getByLabel("Neue Aufgabe").fill("Befund anfordern");
  await page.getByRole("button", { name: "Hinzufügen" }).click();
  const aufgabe = page.getByRole("listitem").filter({ hasText: "Befund anfordern" });
  await expect(aufgabe).toBeVisible();
  await aufgabe.getByRole("button", { name: "Als erledigt markieren" }).click();
  await expect(page.getByRole("button", { name: "Wieder öffnen" })).toBeVisible();
});

test("Feiertage und Urlaub im Kalender", async ({ page }) => {
  await neuePraxis(page);
  await page.goto("/kalender?woche=2026-12-21");
  // Die Namen stehen im Raster und in der Wochenliste fürs Handy; sichtbar ist je eine Fassung.
  const sichtbar = { visible: true };
  await expect(page.getByText("Christtag").filter(sichtbar)).toBeVisible();
  await expect(page.getByText("Stefanitag").filter(sichtbar)).toBeVisible();

  const karte = page.locator("section", { hasText: "Urlaub und Abwesenheit" });
  await karte.getByLabel("Von").fill("2026-12-28");
  await karte.getByLabel("Bis").fill("2027-01-02");
  await karte.getByLabel("Notiz (optional)").fill("Skiurlaub");
  await karte.getByRole("button", { name: "Eintragen" }).click();
  await expect(karte.getByText("28.12.2026 – 02.01.2027")).toBeVisible();

  await page.goto("/kalender?woche=2026-12-28");
  await expect(page.getByText("Neujahr").filter(sichtbar)).toBeVisible();
  await expect(page.getByText("Urlaub", { exact: true }).filter(sichtbar).first()).toBeVisible();

  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Abwesenheit löschen" }).click();
  await expect(page.getByText("Skiurlaub")).toHaveCount(0);
});

test("Praxisdaten und Honorare in den Einstellungen ändern", async ({ page }) => {
  await neuePraxis(page);
  await page.goto("/einstellungen");
  await page.getByLabel("Telefon", { exact: true }).fill("+43 1 234 56 78");
  await page.getByLabel("Behandlungsmethode").fill("Hypnosepsychotherapie");
  await page.getByLabel("IBAN").fill("at611904300234573201");
  await page.getByLabel("Name auf Stempel und Honorarnote").fill("Mag. Maria Muster-Huber");
  await page
    .getByLabel("Stempel: Zeilen zwischen Name und Anschrift")
    .fill("Praxis für\nPsychotherapie\nHypnose");
  const gespeichert = page.waitForResponse((r) => r.request().method() === "POST");
  await page.getByRole("button", { name: "Speichern" }).first().click();
  await gespeichert;
  await page.reload();
  await expect(page.getByLabel("Telefon", { exact: true })).toHaveValue("+43 1 234 56 78");
  await expect(page.getByLabel("Behandlungsmethode")).toHaveValue("Hypnosepsychotherapie");
  // Gespeichert ohne Leerzeichen, angezeigt in Vierergruppen.
  await expect(page.getByLabel("IBAN")).toHaveValue("AT61 1904 3002 3457 3201");

  // Sitzungsart löschen, nach Rückfrage.
  const arten = page.locator("section", { hasText: "Sitzungsarten und Honorare" });
  page.once("dialog", (d) => d.accept());
  await arten.getByRole("button", { name: "Sitzungsart „Paarsitzung“ löschen" }).click();
  await expect(
    arten.getByRole("button", { name: "Sitzungsart „Paarsitzung“ löschen" }),
  ).toHaveCount(0);
  await expect(arten.getByLabel("Name der Sitzungsart").first()).toBeVisible();

  // Vorschau des Stempels, dann eine fotografierte Unterschrift (dunkler Strich auf hellem Papier).
  const karte = page.locator("section", { hasText: "Stempel und Unterschrift" });
  await expect(karte.getByText("Hypnose", { exact: true })).toBeVisible();
  await expect(karte.getByText("Mag. Maria Muster-Huber")).toBeVisible();
  await expect(karte.getByText("Tel.: +43 1 234 56 78")).toBeVisible();
  const foto = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 600;
    c.height = 300;
    const g = c.getContext("2d");
    if (!g) return "";
    g.fillStyle = "#f2efe8";
    g.fillRect(0, 0, 600, 300);
    g.strokeStyle = "#1f2f7a";
    g.lineWidth = 6;
    g.beginPath();
    g.moveTo(80, 220);
    g.bezierCurveTo(200, 40, 320, 280, 520, 90);
    g.stroke();
    return c.toDataURL("image/jpeg").split(",")[1] ?? "";
  });
  await karte.getByLabel("Unterschrift").setInputFiles({
    name: "unterschrift.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from(foto, "base64"),
  });
  await expect(karte.getByAltText("Neue Unterschrift")).toBeVisible();
  await karte.getByRole("button", { name: "Unterschrift übernehmen" }).click();
  await expect(karte.getByAltText("Unterschrift", { exact: true }).first()).toBeVisible();
  await expect(karte.getByRole("button", { name: "Unterschrift entfernen" })).toBeVisible();
});

test("Klick ins Kalenderraster schlägt Tag und Uhrzeit für den neuen Termin vor", async ({
  page,
}) => {
  await neuePraxis(page);
  await patientAnlegen(page, "Clara", "Moser");
  await page.goto("/kalender?woche=2026-11-09");
  await page.getByRole("link", { name: "Neuer Termin am 11.11.2026 um 14:30" }).click();
  await expect(page).toHaveURL(/datum=2026-11-11&uhrzeit=14:30/);
  const formular = page.locator("#neuer-termin");
  await expect(formular.getByLabel("Datum")).toHaveValue("2026-11-11");
  await expect(formular.getByLabel("Uhrzeit")).toHaveValue("14:30");
  await formular.getByRole("button", { name: "Termin anlegen" }).click();
  await expect(page.getByRole("link", { name: /14:30 Clara Moser/ })).toBeVisible();
});

test("Serie alle zwei Wochen bis zu einem Tag, Feiertag ausgelassen", async ({ page }) => {
  await neuePraxis(page);
  await patientAnlegen(page, "Clara", "Moser");
  await page.goto("/kalender?am=2026-11-23&datum=2026-11-24&uhrzeit=09:00");
  const formular = page.locator("#neuer-termin");
  // Einmalig zeigt keine Felder für das Ende.
  await expect(formular.getByLabel("Anzahl der Termine")).toHaveCount(0);
  await formular.getByLabel("Wiederholen").selectOption({ label: "Alle 2 Wochen" });
  await expect(formular.getByLabel("Anzahl der Termine")).toHaveValue("10");
  await formular.getByRole("radio", { name: /am/ }).check();
  await formular.getByLabel("Letzter möglicher Tag").fill("2027-01-19");
  await expect(formular.getByLabel("Feiertage und eigene Abwesenheiten auslassen")).toBeChecked();
  await formular.getByRole("button", { name: "Termin anlegen" }).click();
  await expect(formular.getByRole("status").filter({ hasText: "Ausgelassen" })).toHaveText(
    "4 Termine angelegt. Ausgelassen: 08.12.2026 (Mariä Empfängnis).",
  );
  await page.goto("/kalender?am=2026-12-21");
  await expect(page.getByRole("link", { name: /09:00 Clara Moser/ })).toBeVisible();
  await page.goto("/kalender?am=2026-12-07");
  await expect(page.getByRole("link", { name: /09:00 Clara Moser/ })).toHaveCount(0);
});

test("Orte, Warnung vor Überschneidung und Tag- und Monatsansicht im Kalender", async ({
  page,
}) => {
  await neuePraxis(page);
  await page.goto("/einstellungen");
  const orte = page.locator("section", { hasText: "Orte und Rechnungsadressen" });
  await orte.getByLabel("Ort", { exact: true }).nth(0).fill("Wien");
  await orte.getByLabel("Straße", { exact: true }).nth(0).fill("Heinrichsgasse 3");
  // Zur PLZ wird der Ort nachgeschlagen; von Hand Geschriebenes bleibt beim Ändern der PLZ.
  await orte.getByLabel("PLZ").nth(0).fill("1010");
  await expect(orte.getByLabel("Ort laut Anschrift").nth(0)).toHaveValue("Wien");
  // Ohne Orte steht eine leere Zeile da; weitere kommen erst mit „Ort hinzufügen“.
  await expect(orte.getByLabel("Ort", { exact: true })).toHaveCount(1);
  await orte.getByRole("button", { name: "+ Ort hinzufügen" }).click();
  await orte.getByLabel("Ort", { exact: true }).nth(1).fill("Eggendorf im Thale");
  await orte.getByLabel("Ort laut Anschrift").nth(1).fill("Eggendorf im Thale");
  await orte.getByLabel("PLZ").nth(1).fill("1100");
  await expect(orte.getByLabel("Ort laut Anschrift").nth(1)).toHaveValue("Eggendorf im Thale");
  await orte.getByLabel("PLZ").nth(1).fill("2031");
  await orte.getByLabel("Straße", { exact: true }).nth(1).fill("Hauptstraße 1");
  const gespeichert = page.waitForResponse((r) => r.request().method() === "POST");
  await orte.getByRole("button", { name: "Speichern" }).click();
  await gespeichert;

  await patientAnlegen(page, "Clara", "Moser");
  await page.goto("/kalender?am=2026-11-09&datum=2026-11-11&uhrzeit=10:00");
  const formular = page.locator("#neuer-termin");
  // Hat die Praxis Orte, ist der Ort Pflicht.
  await expect(formular.getByLabel("Ort")).toHaveAttribute("required", "");
  await formular.getByLabel("Ort").selectOption("Eggendorf im Thale");
  await formular.getByRole("button", { name: "Termin anlegen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Termin angelegt" })).toBeVisible();
  await expect(page.getByRole("link", { name: /10:00 Clara Moser Ort: Eggendorf/ })).toBeVisible();

  // Eine halbe Stunde später überschneidet sich: erst Warnung, dann „Trotzdem anlegen“.
  await formular.getByLabel("Uhrzeit").fill("10:30");
  await formular.getByLabel("Ort").selectOption("Wien");
  await formular.getByRole("button", { name: "Termin anlegen" }).click();
  await expect(formular.getByRole("alert")).toContainText(
    "Überschneidet sich mit einem Termin am 11.11.2026, 10:00–10:50.",
  );
  await expect(page.getByRole("link", { name: /10:30 Clara Moser/ })).toHaveCount(0);
  await formular.getByRole("button", { name: "Trotzdem anlegen" }).click();
  await expect(page.getByRole("link", { name: /10:30 Clara Moser/ })).toBeVisible();

  await page.getByRole("link", { name: "Tag", exact: true }).click();
  await expect(page).toHaveURL(/ansicht=tag&am=2026-11-09/);
  await page.goto("/kalender?ansicht=tag&am=2026-11-11");
  await expect(page.getByText("Mittwoch, 11. November 2026")).toBeVisible();
  await expect(
    page.getByRole("link", { name: /10:00–10:50 Clara Moser .*Ort: Eggendorf im Thale/ }),
  ).toBeVisible();

  await page.getByRole("link", { name: "Monat", exact: true }).click();
  await expect(page.getByText("November 2026", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /10:00 Clara Moser/ })).toBeVisible();
  await page.getByRole("link", { name: "Nächster Monat" }).click();
  await expect(page.getByText("Dezember 2026", { exact: true })).toBeVisible();

  // Ort mit Rechnungsadresse löschen: erst mit „Speichern“, bis dahin rückgängig.
  await page.goto("/einstellungen");
  await orte.getByRole("button", { name: "Ort „Wien“ löschen" }).click();
  await expect(orte.getByText("„Wien“ wird mit „Speichern“ gelöscht.")).toBeVisible();
  await orte.getByRole("button", { name: "Rückgängig" }).click();
  await expect(orte.getByLabel("Ort", { exact: true }).nth(0)).toHaveValue("Wien");
  await orte.getByRole("button", { name: "Ort „Wien“ löschen" }).click();
  const geloescht = page.waitForResponse((r) => r.request().method() === "POST");
  await orte.getByRole("button", { name: "Speichern" }).click();
  await geloescht;
  await page.reload();
  await expect(orte.getByLabel("Ort", { exact: true }).nth(0)).toHaveValue("Eggendorf im Thale");
  await expect(orte.getByLabel("Straße", { exact: true }).nth(0)).toHaveValue("Hauptstraße 1");
  await expect(orte.getByRole("button", { name: "Ort „Wien“ löschen" })).toHaveCount(0);
  // Nur hinterlegte Orte, keine leere Zeile.
  await expect(orte.getByLabel("Ort", { exact: true })).toHaveCount(1);
  // Der Termin in Wien bleibt.
  await page.goto("/kalender?ansicht=tag&am=2026-11-11");
  await expect(
    page.getByRole("link", { name: /10:30–11:20 Clara Moser .*Ort: Wien/ }),
  ).toBeVisible();
});
