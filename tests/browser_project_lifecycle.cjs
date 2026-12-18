/* Run only against a disposable PHB_TEST_URL. Exercises project lifecycle and offer detail themes. */
const {
  chromium,
  expect,
} = require("../frontend/node_modules/@playwright/test");
const { skipProjectTour, useFullScale } = require("./browser_helpers.cjs");
const assert = require("node:assert/strict");
const base = process.env.PHB_TEST_URL;
if (!base) throw Error("Use a disposable PHB_TEST_URL.");
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  try {
    const page = await browser.newPage({ locale: "de-DE" }),
      errors = [];
    await useFullScale(page);
    page.on("pageerror", (error) => errors.push(error.message));
    const title = "Archivtest " + Date.now();
    await page.goto(base + "/");
    await page
      .getByRole("button", { name: "Neues Projekt", exact: true })
      .click();
    await page
      .getByRole("textbox", { name: "Projekttitel", exact: true })
      .fill(title);
    await page
      .getByRole("button", { name: "Projekt anlegen", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toBeHidden();
    const projects = (
      await (await page.request.get(base + "/api/projects")).json()
    ).projects;
    const project = projects.find((row) => row.title === title);
    assert(project?.can_delete);
    // Editing metadata must not submit an obsolete archive flag from the original card.
    await page
      .getByRole("button", {
        name: "Projekt bearbeiten: " + title,
        exact: true,
      })
      .click();
    const edit = page.getByRole("dialog", {
      name: "Projekt bearbeiten",
      exact: true,
    });
    await page.request.patch(base + "/api/projects/" + project.id, {
      data: { archived: true },
    });
    await edit
      .getByRole("textbox", { name: "Beschreibung (optional)", exact: true })
      .fill("Metadaten bleiben unabhängig vom Archivstatus.");
    await edit.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(edit).toBeHidden();
    assert.equal(
      (
        await (
          await page.request.get(base + "/api/projects/" + project.id)
        ).json()
      ).project.archived,
      true,
    );
    await page.getByRole("button", { name: /Archivierte Projekte \(/ }).click();
    await page
      .getByRole("button", {
        name: "Projekt wiederherstellen: " + title,
        exact: true,
      })
      .click();
    await page
      .getByRole("button", {
        name: "Projekt archivieren: " + title,
        exact: true,
      })
      .click();
    const archive = page.getByRole("button", {
      name: /Archivierte Projekte \(/,
    });
    await expect(archive).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByRole("heading", { name: title, exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: /Aktive Projekte \(/ }).click();
    await expect(
      page.getByRole("heading", { name: title, exact: true }),
    ).toHaveCount(0);
    await archive.click();
    await page
      .getByRole("button", {
        name: "Projekt wiederherstellen: " + title,
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("heading", { name: title, exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Projekt löschen: " + title, exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "Leeres Projekt löschen",
      exact: true,
    });
    const remove = dialog.getByRole("button", {
      name: "Endgültig löschen",
      exact: true,
    });
    await expect(remove).toBeDisabled();
    await dialog
      .getByRole("textbox", {
        name: "Projekttitel zur Bestätigung",
        exact: true,
      })
      .fill("falsch");
    await expect(remove).toBeDisabled();
    await dialog
      .getByRole("textbox", {
        name: "Projekttitel zur Bestätigung",
        exact: true,
      })
      .fill(title);
    await remove.click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("heading", { name: title, exact: true }),
    ).toHaveCount(0);
    const newProject = await (
      await page.request.post(base + "/api/projects", {
        data: { title: "Belegt " + title },
      })
    ).json();
    const owner = newProject.project.id;
    await skipProjectTour(page.request, base, owner);
    assert(owner > project.id);
    const headers = { "X-PHB-Project": String(owner) };
    const note = await page.request.post(base + "/api/project-work", {
      headers,
      data: { kind: "note", title: "Sperrt Löschung" },
    });
    assert.equal(note.status(), 201, await note.text());
    await page.reload();
    await expect(
      page.getByRole("button", {
        name: "Projekt löschen: Belegt " + title,
        exact: true,
      }),
    ).toBeEnabled();
    await page
      .getByRole("button", {
        name: "Projekt löschen: Belegt " + title,
        exact: true,
      })
      .click();
    const blocked = page.getByRole("dialog", {
      name: "Projekt löschen – Voraussetzungen",
      exact: true,
    });
    await expect(
      blocked.getByText("To-dos oder Notizen: 1", { exact: true }),
    ).toBeVisible();
    await expect(
      blocked.getByRole("button", { name: "Endgültig löschen", exact: true }),
    ).toBeDisabled();
    await blocked
      .getByRole("button", { name: "Schließen", exact: true })
      .click();
    const offer = await page.request.post(base + "/api/offers/manual", {
      headers,
      data: { vendor: "Darkmode " + title, gross: 1000, category: "Sonstiges" },
    });
    assert.equal(offer.status(), 201, await offer.text());
    const oid = (await offer.json()).id;
    const accepted = await page.request.post(
      base + "/api/offers/" + oid + "/accept",
      { headers, form: { mode: "offer", confirm: "true" } },
    );
    assert.equal(accepted.status(), 201, await accepted.text());
    await page.goto(base + "/p/" + owner + "/angebote?offer_id=" + oid);
    // The legacy query link opens the offer subpage; the tile lives in the list.
    await expect(page).toHaveURL(base + "/p/" + owner + "/angebote/" + oid);
    const frame = page.frameLocator(
      '.frame-slot:not([hidden]) > iframe[title="Angebotsdetails"]:not([hidden])',
    );
    await expect(frame.locator("#offerEditDialog")).toBeVisible();
    await expect(
      frame.locator("#offerEditExtras [data-work-open]"),
    ).toHaveCount(0);
    await page.goto(base + "/p/" + owner + "/angebote");
    const list = page.frameLocator('iframe[title="Angebote"]:not([hidden])');
    await expect(
      list.locator(
        '#offerList [data-work-open="offer"][data-work-id="' + oid + '"]',
      ),
    ).toHaveCount(1);
    await expect(list.locator(".offer-tile-paid")).toContainText("0 % bezahlt");
    await page.goto(base + "/p/" + owner + "/angebote/" + oid);
    // Theme and semantic stage variations retain readable shared foregrounds and surfaces.
    for (const theme of ["dark", "light"]) {
      await page.evaluate((theme) => {
        localStorage.setItem("mantine-color-scheme-value", theme);
      }, theme);
      await page.reload();
      await expect(frame.locator("#offerEditDialog")).toBeVisible();
      await expect(frame.locator('#offerEditDialog .offer-billing')).toHaveCount(0);
      const colors=await frame.locator('#offerEditDialog').evaluate(element=>({
        theme:document.documentElement.dataset.phbTheme,
        foreground:getComputedStyle(element).color,
        background:getComputedStyle(element).backgroundColor
      }));
      assert.equal(colors.theme,theme);assert.notEqual(colors.foreground,colors.background);
      await page.screenshot({
        path: "/tmp/phb-offer-detail-" + theme + ".png",
        fullPage: true,
      });
    }
    assert.deepEqual(errors, []);
    console.log(
      "PASS project archive/reopen/delete safety and offer detail light/dark; tile to-dos retained.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
