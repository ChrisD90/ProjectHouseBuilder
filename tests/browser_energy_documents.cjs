/* Requires Playwright + Chromium and a disposable database. Creates its own project.
 * Covers funding create/edit/delete on the energy page and project document edit/delete,
 * each checked against the API, after their move to useApiAction/useRecordEditor. */
const { chromium } = require("../frontend/node_modules/playwright"),
  assert = require("node:assert/strict");
const { skipProjectTour } = require("./browser_helpers.cjs");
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
    const pid = (
      await (await page.request.post(base + "/api/projects", { data: { title: "Förderung & Dokumente" } })).json()
    ).project.id;
    const headers = { "X-PHB-Project": String(pid) },
      workspace = base + "/p/" + pid;
    await skipProjectTour(page.request, base, pid);
    const get = async (path) => {
      const response = await page.request.get(base + path, { headers });
      assert(response.ok(), await response.text());
      return response.json();
    };
    const funding = async () => (await get("/api/energy-planning")).funding;
    const documents = async () => (await get("/api/project-documents")).documents;
    const editor = (name) => page.getByRole("dialog", { name, exact: true });
    const question = page.getByRole("dialog", { name: "Bitte bestätigen" });
    const confirm = async () => {
      await question.getByRole("button", { name: "Bestätigen" }).click();
      await question.waitFor({ state: "hidden" });
    };

    // Funding: create, edit, decline delete, delete.
    await page.goto(workspace + "/energieplanung");
    await page.getByRole("button", { name: "Förderung erfassen" }).click();
    let dialog = editor("Förderung erfassen");
    await dialog.getByRole("textbox", { name: "Maßnahme", exact: true }).fill("Fenstertausch Test");
    await dialog.getByRole("textbox", { name: "Erwartet (€)", exact: true }).fill("1234,5");
    await dialog.getByRole("button", { name: "Speichern" }).click();
    await page.getByText("Förderung gespeichert.").waitFor();
    await dialog.waitFor({ state: "hidden" });
    let row = (await funding()).find((r) => r.name === "Fenstertausch Test");
    assert.ok(row, "funding stored");
    assert.equal(Number(row.expected), 1234.5, "German decimal comma stored as 1234.5");

    await page.getByText("Fenstertausch Test").first().click();
    dialog = editor("Förderung bearbeiten");
    await dialog.getByRole("textbox", { name: "Fördergeber", exact: true }).fill("BAFA");
    await dialog.getByRole("button", { name: "Speichern" }).click();
    await dialog.waitFor({ state: "hidden" });
    row = (await funding()).find((r) => r.id === row.id);
    assert.equal(row.provider, "BAFA");
    assert.equal(Number(row.expected), 1234.5, "untouched amount unchanged");

    await page.getByText("Fenstertausch Test").first().click();
    await dialog.getByRole("button", { name: "Löschen" }).click();
    await question.getByRole("button", { name: "Abbrechen" }).click();
    await question.waitFor({ state: "hidden" });
    assert.ok((await funding()).some((r) => r.id === row.id), "declined delete keeps funding");
    await dialog.getByRole("button", { name: "Löschen" }).click();
    await confirm();
    await dialog.waitFor({ state: "hidden" });
    await page.getByText("Förderung gelöscht.").waitFor();
    assert.ok(!(await funding()).some((r) => r.id === row.id), "funding deleted");

    // Project document: edit metadata, delete.
    const upload = await page.request.post(base + "/api/project-documents", {
      headers,
      multipart: {
        title: "Lageplan",
        category: "Bauplan",
        area: "Allgemein",
        file: { name: "Lageplan.txt", mimeType: "text/plain", buffer: Buffer.from("Lageplan") },
      },
    });
    assert(upload.ok(), await upload.text());
    const id = (await upload.json()).document.id;
    await page.goto(workspace + "/projektunterlagen?document_id=" + id);
    dialog = editor("Dokument pflegen");
    await dialog.waitFor();
    await dialog.getByRole("textbox", { name: "Titel", exact: true }).fill("Lageplan neu");
    await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
    await page.getByText("Dokument gespeichert.").waitFor();
    await dialog.waitFor({ state: "hidden" });
    assert.equal((await documents()).find((d) => d.id === id).title, "Lageplan neu");

    await page.goto(workspace + "/projektunterlagen?document_id=" + id);
    await dialog.waitFor();
    await dialog.getByRole("button", { name: "Löschen", exact: true }).click();
    await confirm();
    await dialog.waitFor({ state: "hidden" });
    assert.ok(!(await documents()).some((d) => d.id === id), "document deleted");

    assert.deepEqual(errors, []);
    console.log("energy and document browser checks passed");
  } catch (error) {
    await page.screenshot({ path: "/tmp/phb-energy-documents-failure.png" });
    throw error;
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
