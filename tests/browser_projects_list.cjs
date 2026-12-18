/* Requires Playwright + Chromium and a disposable database. Creates test projects.
 * Covers the project list (create, edit, archive, restore, guarded delete) and saving the
 * overview layout, each checked against the API. */
const { chromium } = require("../frontend/node_modules/playwright"),
  assert = require("node:assert/strict");
const base = process.env.PHB_TEST_URL;
if (!base) throw Error("Set PHB_TEST_URL to a disposable local app instance.");
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage({ locale: "de-DE", viewport: { width: 1440, height: 1000 } }),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    const projects = async () =>
      (await (await page.request.get(base + "/api/projects")).json()).projects;
    const byTitle = async (title) => (await projects()).find((p) => p.title === title);
    const dialog = (name) => page.getByRole("dialog", { name, exact: true });

    // Create.
    await page.goto(base + "/projekte");
    await page.getByRole("button", { name: "Neues Projekt" }).click();
    let editor = dialog("Neues Projekt");
    await editor.getByRole("textbox", { name: "Projekttitel", exact: true }).fill("Gartenhaus Test");
    await editor.getByRole("button", { name: "Projekt anlegen" }).click();
    await page.getByText("Projekt angelegt. Du kannst es jetzt öffnen.").waitFor();
    await editor.waitFor({ state: "hidden" });
    let project = await byTitle("Gartenhaus Test");
    assert.ok(project, "project stored");

    // Edit.
    await page.getByRole("button", { name: "Projekt bearbeiten: Gartenhaus Test" }).click();
    editor = dialog("Projekt bearbeiten");
    await editor.getByRole("textbox", { name: "Projekttitel", exact: true }).fill("Gartenhaus Neu");
    await editor.getByRole("button", { name: "Speichern" }).click();
    await editor.waitFor({ state: "hidden" });
    assert.equal((await projects()).find((p) => p.id === project.id).title, "Gartenhaus Neu");

    // Archive switches to the archived list; restore switches back.
    await page.getByRole("button", { name: "Projekt archivieren: Gartenhaus Neu" }).click();
    await page.getByText("Projekt archiviert.").waitFor();
    assert.equal((await projects()).find((p) => p.id === project.id).archived, true);
    await page.getByRole("button", { name: "Projekt wiederherstellen: Gartenhaus Neu" }).click();
    await page.getByText("Projekt wiederhergestellt.").waitFor();
    assert.equal((await projects()).find((p) => p.id === project.id).archived, false);

    // Delete needs the exact title; a wrong title keeps the button disabled.
    await page.getByRole("button", { name: "Projekt löschen: Gartenhaus Neu" }).click();
    const removal = dialog("Leeres Projekt löschen");
    const confirmButton = removal.getByRole("button", { name: "Endgültig löschen" });
    await removal.getByRole("textbox", { name: "Projekttitel zur Bestätigung" }).fill("Gartenhaus");
    assert.equal(await confirmButton.isDisabled(), true);
    assert.ok((await projects()).some((p) => p.id === project.id));
    await removal.getByRole("textbox", { name: "Projekttitel zur Bestätigung" }).fill("Gartenhaus Neu");
    await confirmButton.click();
    await page.getByText("Leeres Projekt gelöscht.").waitFor();
    await removal.waitFor({ state: "hidden" });
    assert.ok(!(await projects()).some((p) => p.id === project.id), "project deleted");

    // Overview layout: removing a tile is stored only after saving.
    const headers = { "X-PHB-Project": "1" };
    const layout = async () =>
      (await (await page.request.get(base + "/api/dashboard/layout", { headers })).json()).layout;
    const before = await layout();
    await page.goto(base + "/p/1/uebersicht");
    await page.getByRole("button", { name: "Übersicht anpassen" }).click();
    await page.getByRole("button", { name: "Kachel entfernen" }).first().click();
    assert.equal((await layout()).widgets.length, before.widgets.length, "not stored before saving");
    await page.getByRole("button", { name: "Speichern", exact: true }).click();
    await page.getByRole("button", { name: "Übersicht anpassen" }).waitFor();
    assert.equal((await layout()).widgets.length, before.widgets.length - 1, "saved layout stored");

    assert.deepEqual(errors, []);
    console.log("project list and overview browser checks passed");
  } catch (error) {
    await page.screenshot({ path: "/tmp/phb-projects-list-failure.png" });
    throw error;
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
