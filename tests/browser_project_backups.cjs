/* Requires a disposable server with a configured backup target. Never use production data. */
const {
  chromium,
  expect,
} = require("../frontend/node_modules/@playwright/test");
const { skipProjectTour } = require("./browser_helpers.cjs");
const assert = require("node:assert/strict");
const base = process.env.PHB_TEST_URL;
if (!base)
  throw Error("Use a disposable PHB_TEST_URL with a configured backup folder.");
(async () => {
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH ||
      (require("node:fs").existsSync("/usr/bin/chromium")
        ? "/usr/bin/chromium"
        : undefined),
    args: ["--no-sandbox"],
  });
  try {
    const page = await browser.newPage({ locale: "de-DE" }),
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const token = Date.now();
    async function create(path, data, owner) {
      const r = await page.request.post(base + path, {
        headers: owner ? { "X-PHB-Project": String(owner) } : {},
        data,
      });
      assert.equal(r.status(), 201, await r.text());
      return r.json();
    }
    const a = (await create("/api/projects", { title: "Backup A " + token }))
      .project.id;
    const b = (await create("/api/projects", { title: "Backup B " + token }))
      .project.id;
    for (const id of [a, b]) await skipProjectTour(page.request, base, id);
    for (const id of [a, b]) {
      await create(
        "/api/project-work",
        { title: "Bleibt " + id, kind: "note" },
        id,
      );
      const upload = await page.request.post(base + "/api/project-documents", {
        headers: { "X-PHB-Project": String(id) },
        multipart: {
          file: {
            name: "original.txt",
            mimeType: "text/plain",
            buffer: Buffer.from("Original Projekt " + id),
          },
        },
      });
      assert.equal(upload.status(), 201, await upload.text());
    }
    const bBefore = (
      await (
        await page.request.get(base + "/api/project-work", {
          headers: { "X-PHB-Project": String(b) },
        })
      ).json()
    ).items;
    const bDocs = (
      await (
        await page.request.get(base + "/api/project-documents", {
          headers: { "X-PHB-Project": String(b) },
        })
      ).json()
    ).documents;
    const backupB = await create("/api/backup/create", {}, b);
    await page.goto(base + "/p/" + a + "/daten");
    // Daten & Backups is a native page; its dialogs are Mantine modals.
    const status = page.getByRole("status", { name: "Backupstatus" });
    const notice = page.getByRole("status", { name: "Hinweis" });
    await expect(status).toContainText(
      "Backup A " + token,
    );
    await page
      .getByRole("button", {
        name: "Jetzt Projektbackup erstellen",
        exact: true,
      })
      .click();
    await expect(notice).toContainText(
      "Projektbackup erstellt und geprüft",
    );
    const downloadEvent = page.waitForEvent("download");
    await page
      .getByRole("link", { name: /Projektarchiv herunterladen/ })
      .click();
    const download = await downloadEvent;
    assert(download.suggestedFilename().startsWith("PHB_Project_" + a + "_"));
    await download.saveAs("/tmp/phb-browser-project-backup-" + a + ".zip");
    await page
      .getByRole("button", { name: "Backup wiederherstellen …", exact: true })
      .click();
    const restore = page.getByRole("dialog", {
      name: "Projekt aus Backup wiederherstellen",
      exact: true,
    });
    await restore
      .getByRole("textbox", { name: "Vorhandenes Backup", exact: true })
      .click();
    // Only this project's backups are offered: the one just created.
    await expect(page.getByRole("option")).toHaveCount(1);
    assert(
      !(await page.getByRole("listbox").textContent()).includes(
        backupB.filename,
      ),
    );
    await page.keyboard.press("Escape");
    const other = await page.request.get(base + "/api/project-archive.zip", {
      headers: { "X-PHB-Project": String(b) },
    });
    assert.equal(other.status(), 200, await other.text());
    const upload = restore.locator("input[type=file]");
    const verifyInfo = restore.getByRole("status", { name: "Prüfergebnis" });
    const perform = restore.getByRole("button", {
      name: "Geprüftes Backup wiederherstellen",
      exact: true,
    });
    const verify = restore.getByRole("button", {
      name: "Backup zuerst prüfen",
      exact: true,
    });
    await upload.setInputFiles({
        name: "other.zip",
        mimeType: "application/zip",
        buffer: await other.body(),
      });
    await verify.click();
    await expect(verifyInfo).toContainText("anderen Projekt");
    await expect(perform).toBeDisabled();
    await upload.setInputFiles("/tmp/phb-browser-project-backup-" + a + ".zip");
    await verify.click();
    await expect(verifyInfo).toContainText(
      "Backup geprüft",
    );
    await create(
      "/api/project-work",
      { title: "Nach dem Backup", kind: "note" },
      a,
    );
    await restore
      .getByRole("textbox", { name: /BACKUP WIEDERHERSTELLEN eingeben/ })
      .fill("BACKUP WIEDERHERSTELLEN");
    await perform.click();
    const confirm = page.getByRole("dialog", { name: "Bitte bestätigen" });
    await confirm.getByRole("button", { name: "Bestätigen", exact: true }).click();
    await expect(notice).toContainText(
      "Dieses Projekt wurde wiederhergestellt",
      { timeout: 15000 },
    );
    let aRows = (
      await (
        await page.request.get(base + "/api/project-work", {
          headers: { "X-PHB-Project": String(a) },
        })
      ).json()
    ).items;
    assert.deepEqual(
      aRows.map((x) => x.title),
      ["Bleibt " + a],
    );
    await restore.getByRole("button", { name: "Schließen", exact: true }).last().click();
    await expect(restore).toBeHidden();
    await page.getByRole("button", { name: /Erweiterte Aktionen/ }).click();
    const reset = page.getByRole("button", {
      name: "Projekt endgültig zurücksetzen",
      exact: true,
    });
    await expect(reset).toBeDisabled();
    await page.getByRole("checkbox", { name: /Ich habe verstanden/ }).check();
    await page
      .getByRole("textbox", { name: /ALLE DATEN LÖSCHEN eingeben/ })
      .fill("ALLE DATEN LÖSCHEN");
    await reset.click();
    await confirm.getByRole("button", { name: "Bestätigen", exact: true }).click();
    await expect(notice).toContainText(
      "Projekt zurückgesetzt",
    );
    aRows = (
      await (
        await page.request.get(base + "/api/project-work", {
          headers: { "X-PHB-Project": String(a) },
        })
      ).json()
    ).items;
    assert.deepEqual(aRows, []);
    assert.deepEqual(
      (
        await (
          await page.request.get(base + "/api/project-work", {
            headers: { "X-PHB-Project": String(b) },
          })
        ).json()
      ).items,
      bBefore,
    );
    const otherDocs = (
      await (
        await page.request.get(base + "/api/project-documents", {
          headers: { "X-PHB-Project": String(b) },
        })
      ).json()
    ).documents;
    assert.deepEqual(otherDocs, bDocs);
    const preview = await page.request.get(
      base + "/api/project-documents/" + otherDocs[0].id + "/preview",
      { headers: { "X-PHB-Project": String(b) } },
    );
    assert.equal(preview.status(), 200);
    assert((await preview.text()).includes("Original Projekt " + b));
    assert.deepEqual(errors, []);
    console.log(
      "PASS project-specific backup UI, scoped ZIP download, foreign backup rejection, restore and reset; other project records and originals unchanged",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
