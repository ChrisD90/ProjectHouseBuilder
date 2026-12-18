/* Requires Playwright + Chromium and a disposable database. Creates test records.
 * Covers the master data page after its move to useApiAction/useRecordEditor:
 * company create/edit/cancel/delete, favorites, trade add/rename/duplicate/delete
 * and restoring the default categories. Every write is checked against the API. */
const { chromium } = require("../frontend/node_modules/playwright"),
  assert = require("node:assert/strict");
const base = process.env.PHB_TEST_URL;
if (!base) throw Error("Set PHB_TEST_URL to a disposable local app instance.");
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    headless: true,
    args: ["--no-sandbox"],
  });
  try {
    const page = await browser.newPage({ locale: "de-DE" }),
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const get = async (path) =>
      (await page.request.get(base + path, { headers: { "X-PHB-Project": "1" } })).json();
    const companies = async () => (await get("/api/costs")).contractors;
    const trades = async () => (await get("/api/trades")).trades;
    const dialog = () => page.getByRole("dialog").last();
    const question = () => page.getByRole("dialog", { name: "Bitte bestätigen" });
    const confirm = async () => {
      await question().getByRole("button", { name: "Bestätigen" }).click();
      await question().waitFor({ state: "hidden" });
    };

    await page.goto(base + "/p/1/stammdaten");
    await page.getByRole("tab", { name: "Firmen" }).waitFor();

    // Create a company.
    await page.getByRole("button", { name: "Firma anlegen" }).click();
    await dialog().getByLabel("Firmenname").fill("Testbau Müller GmbH");
    await dialog().getByLabel("Ansprechpartner", { exact: true }).fill("Anna Müller");
    await dialog().getByRole("button", { name: "Speichern" }).click();
    await page.getByText("Firma gespeichert.").waitFor();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    let company = (await companies()).find((c) => c.name === "Testbau Müller GmbH");
    assert.ok(company, "company stored");
    assert.equal(company.contact, "Anna Müller");

    // Missing name: the browser blocks the submit, nothing is stored.
    const before = (await companies()).length;
    await page.getByRole("button", { name: "Firma anlegen" }).click();
    await dialog().getByRole("button", { name: "Speichern" }).click();
    assert.equal(
      await dialog().getByLabel("Firmenname").evaluate((e) => e.validity.valueMissing),
      true,
    );
    assert.equal((await companies()).length, before);
    await dialog().getByRole("button", { name: "Abbrechen" }).click();
    await page.getByRole("dialog").waitFor({ state: "detached" });

    // Edit, then cancel with discard: nothing is stored.
    await page.getByRole("button", { name: "Testbau Müller GmbH öffnen" }).click();
    await dialog().getByLabel("Ansprechpartner", { exact: true }).fill("Bernd Neu");
    await dialog().getByRole("button", { name: "Abbrechen" }).click();
    await confirm();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    company = (await companies()).find((c) => c.id === company.id);
    assert.equal(company.contact, "Anna Müller", "cancelled edit is not stored");

    // Edit and save.
    await page.getByRole("button", { name: "Testbau Müller GmbH öffnen" }).click();
    assert.equal(
      await dialog().getByLabel("Ansprechpartner", { exact: true }).inputValue(),
      "Anna Müller",
      "reopened form shows stored value, not the discarded draft",
    );
    await dialog().getByLabel("Telefon", { exact: true }).fill("0123 456");
    await dialog().getByRole("button", { name: "Speichern" }).click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    company = (await companies()).find((c) => c.id === company.id);
    assert.equal(company.phone, "0123 456");
    assert.equal(company.contact, "Anna Müller");

    // Favorite toggles and the card reflects it.
    const star = page.getByRole("button", { name: "Testbau Müller GmbH als Favorit" });
    await star.click();
    await page.waitForFunction(
      () =>
        document
          .querySelector('[aria-label="Testbau Müller GmbH als Favorit"]')
          ?.getAttribute("aria-pressed") === "true",
    );
    assert.equal((await companies()).find((c) => c.id === company.id).favorite, true);

    // Trades: add, duplicate (server error stays in the dialog), rename, delete.
    await page.getByRole("tab", { name: "Gewerke" }).click();
    await page.getByRole("button", { name: "Eintrag hinzufügen" }).click();
    await dialog().getByLabel("Name").fill("Testgewerk Lehmbau");
    await dialog().getByRole("button", { name: "Speichern" }).click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    let trade = (await trades()).find((t) => t.name === "Testgewerk Lehmbau");
    assert.ok(trade, "trade stored");

    await page.getByRole("button", { name: "Eintrag hinzufügen" }).click();
    await dialog().getByLabel("Name").fill("Testgewerk Lehmbau");
    await dialog().getByRole("button", { name: "Speichern" }).click();
    await dialog().getByText("Dieses Gewerk existiert bereits.").waitFor();
    assert.equal(
      (await trades()).filter((t) => t.name === "Testgewerk Lehmbau").length,
      1,
      "duplicate not stored",
    );
    await dialog().getByRole("button", { name: "Schließen" }).click();
    await confirm();
    await page.getByRole("dialog").waitFor({ state: "detached" });

    const row = page.getByText("Testgewerk Lehmbau", { exact: true }).locator("xpath=..");
    await row.getByRole("button", { name: "Umbenennen" }).click();
    await dialog().getByLabel("Name").fill("Testgewerk Lehmputz");
    await dialog().getByRole("button", { name: "Speichern" }).click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    trade = (await trades()).find((t) => t.id === trade.id);
    assert.equal(trade.name, "Testgewerk Lehmputz");

    // Declining the delete question keeps the entry.
    const renamed = page.getByText("Testgewerk Lehmputz", { exact: true }).locator("xpath=..");
    await renamed.getByRole("button", { name: "Löschen" }).click();
    await question().getByRole("button", { name: "Abbrechen" }).click();
    await question().waitFor({ state: "hidden" });
    assert.ok((await trades()).some((t) => t.id === trade.id), "declined delete keeps entry");
    await renamed.getByRole("button", { name: "Löschen" }).click();
    await confirm();
    await page.getByText("Testgewerk Lehmputz", { exact: true }).waitFor({ state: "detached" });
    assert.ok(!(await trades()).some((t) => t.id === trade.id), "trade deleted");

    // Restore default categories reports the server message.
    await page.getByRole("tab", { name: "Kategorien" }).click();
    await page.getByRole("button", { name: "Standardliste wiederherstellen" }).click();
    await confirm();
    await page.locator(".mantine-Notification-root").last().waitFor();

    // Delete the company.
    await page.getByRole("tab", { name: "Firmen" }).click();
    await page.getByRole("button", { name: "Testbau Müller GmbH öffnen" }).click();
    await dialog().getByRole("button", { name: "Löschen" }).click();
    await confirm();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    assert.ok(!(await companies()).some((c) => c.id === company.id), "company deleted");

    assert.deepEqual(errors, []);
    console.log("master data browser checks passed");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
