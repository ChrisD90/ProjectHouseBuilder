/* Use a disposable server: creates projects, offers, phases, tasks, todos and notes. */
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
    executablePath:
      process.env.CHROMIUM_PATH ||
      (require("node:fs").existsSync("/usr/bin/chromium")
        ? "/usr/bin/chromium"
        : undefined),
    args: ["--no-sandbox"],
  });
  try {
    const page = await browser.newPage({
      locale: "de-DE",
      viewport: { width: 1440, height: 1000 },
    });
    await useFullScale(page);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const stamp = Date.now();
    async function request(path, data) {
      const r = await page.request.post(base + path, { data });
      assert.equal(r.status(), 201, await r.text());
      return r.json();
    }
    const project = (
      await request("/api/projects", { title: "To-do Dialogtest " + stamp })
    ).project.id;
    await skipProjectTour(page.request, base, project);
    const root = base + "/p/" + project;
    // API fixtures explicitly address the same project as the UI.
    async function fixture(path, data) {
      const r = await page.request.post(base + path, {
        headers: { "X-PHB-Project": String(project) },
        data,
      });
      assert.equal(r.status(), 201, await r.text());
      return r.json();
    }
    const offer = await fixture("/api/offers/manual", {
      vendor: "Dialogfirma " + stamp,
      gross: 1000,
      category: "Sonstiges",
    });
    const acceptance = await page.request.post(
      base + "/api/offers/" + offer.id + "/accept",
      {
        headers: { "X-PHB-Project": String(project) },
        form: { mode: "offer", confirm: "true" },
      },
    );
    assert.equal(acceptance.status(), 201, await acceptance.text());
    const phase = (
      await fixture("/api/phases", {
        title: "Dialogphase",
        start_date: "2027-01-01",
      })
    ).phase;
    const task = await fixture("/api/tasks", {
      code: "D1",
      name: "Dialogarbeitspaket",
      phase_id: phase.id,
      trade: "Sonstiges",
      duration: 3,
      status: "Offen",
    });
    await page.goto(root + "/angebote");
    const card = page.locator('[data-offer-card="' + offer.id + '"]');
    const offerButton = card.getByRole("button", {
      name: /^To-dos & Notizen anzeigen/,
    });
    const openTodos = (n) =>
      expect(offerButton).toHaveAttribute(
        "aria-label",
        "To-dos & Notizen anzeigen · " + n + " offene To-dos",
      );
    await offerButton.waitFor();
    await expect(
      card.getByRole("button", { name: /^Zugeordnete Rechnungen anzeigen/ }),
    ).toBeVisible();
    await openTodos(0);
    await offerButton.click();
    const list = page.getByRole("dialog", {
      name: "To-dos & Notizen",
      exact: true,
    });
    await list.waitFor();
    await expect(page).toHaveURL(/\/angebote$/);
    async function create(kind, title) {
      await list
        .getByRole("button", {
          name: kind === "note" ? "Neue Notiz" : "Neues To-do",
          exact: true,
        })
        .click();
      const editor = page.getByRole("dialog", {
        name: kind === "note" ? "Neue Notiz" : "Neues To-do",
        exact: true,
      });
      await editor
        .getByRole("textbox", { name: "Titel", exact: true })
        .fill(title);
      await editor
        .getByRole("textbox", { name: "Details", exact: true })
        .fill("Gemeinsamer Dialog");
      await expect(
        editor.getByRole("checkbox", { name: "Erledigt", exact: true }),
      ).toHaveCount(kind === "note" ? 0 : 1);
      await editor
        .getByRole("button", { name: "Speichern", exact: true })
        .click();
      await editor.waitFor({ state: "hidden" });
      await expect(list.getByText(title, { exact: true })).toBeVisible();
    }
    const title = "Rückfrage " + stamp;
    await create("todo", title);
    await openTodos(1);
    await list
      .getByRole("checkbox", {
        name: "To-do abschließen: " + title,
        exact: true,
      })
      .check();
    await expect(
      list.getByRole("checkbox", {
        name: "To-do wieder öffnen: " + title,
        exact: true,
      }),
    ).toBeChecked();
    await openTodos(0);
    await list
      .getByRole("button", {
        name: "Eintrag bearbeiten: " + title,
        exact: true,
      })
      .click();
    let edit = page.getByRole("dialog", {
      name: "To-do bearbeiten",
      exact: true,
    });
    await edit
      .getByRole("textbox", { name: "Titel", exact: true })
      .fill(title + " geändert");
    await edit.getByRole("button", { name: "Schließen", exact: true }).click();
    let confirm = page.getByRole("dialog", {
      name: "Bitte bestätigen",
      exact: true,
    });
    await confirm
      .getByRole("button", { name: "Abbrechen", exact: true })
      .click();
    await expect(edit).toBeVisible();
    await edit.getByRole("button", { name: "Speichern", exact: true }).click();
    await edit.waitFor({ state: "hidden" });
    const updated = title + " geändert";
    await list
      .getByRole("button", { name: "Archivieren: " + updated, exact: true })
      .click();
    await expect(list.getByText(updated, { exact: true })).toHaveCount(0);
    await openTodos(0);
    await list
      .getByRole("checkbox", { name: "Archiv anzeigen", exact: true })
      .check();
    await expect(list.getByText(updated, { exact: true })).toBeVisible();
    await expect(
      list.getByRole("checkbox", {
        name: "To-do wieder öffnen: " + updated,
        exact: true,
      }),
    ).toBeDisabled();
    await list
      .getByRole("button", {
        name: "Wiederherstellen: " + updated,
        exact: true,
      })
      .click();
    await expect(list.getByText(updated, { exact: true })).toHaveCount(0);
    await list
      .getByRole("checkbox", { name: "Archiv anzeigen", exact: true })
      .uncheck();
    await expect(
      list.getByRole("checkbox", {
        name: "To-do wieder öffnen: " + updated,
        exact: true,
      }),
    ).toBeChecked();
    const note = "Angebotsnotiz " + stamp;
    await create("note", note);
    await list
      .getByRole("button", { name: "Archivieren: " + note, exact: true })
      .click();
    await list
      .getByRole("checkbox", { name: "Archiv anzeigen", exact: true })
      .check();
    await expect(list.getByText(note, { exact: true })).toBeVisible();
    await list
      .getByRole("button", { name: "Löschen: " + note, exact: true })
      .click();
    confirm = page.getByRole("dialog", {
      name: "Bitte bestätigen",
      exact: true,
    });
    await confirm
      .getByRole("button", { name: "Bestätigen", exact: true })
      .click();
    await expect(list.getByText(note, { exact: true })).toHaveCount(0);
    await list.getByRole("button", { name: "Schließen", exact: true }).click();
    console.log(
      "PASS offer tile, live counter, shared editor, dirty guard, completion, archive/restore and delete",
    );

    // Stored work packages and phases keep their source to-dos in the native dialogs.
    const workspace =
      base + new URL(page.url()).pathname.replace(/\/angebote$/, "");
    for (const [key, id, title, name] of [
      ["task_id", task.id, /^Arbeitspaket · /, "Arbeitspaket-To-do"],
      ["phase_id", phase.id, /^Bauphase · /, "Bauphasen-To-do"],
    ]) {
      await page.goto(workspace + "/?" + key + "=" + id);
      const dialog = page.getByRole("dialog", { name: title });
      await dialog.waitFor();
      await dialog
        .getByRole("button", {
          name: /^To-dos & Notizen anzeigen · 0 offene To-dos$/,
        })
        .click();
      await list.waitFor();
      await create("todo", name);
      await list
        .getByRole("button", { name: "Schließen", exact: true })
        .click();
      await expect(dialog).toBeVisible();
      await expect(
        dialog.getByRole("button", {
          name: /^To-dos & Notizen anzeigen · 1 offene To-dos$/,
        }),
      ).toBeVisible();
    }
    // The source list and its editor stack above the work package dialog.
    await page.goto(workspace + "/?task_id=" + task.id);
    const taskDialog = page.getByRole("dialog", { name: /^Arbeitspaket · / });
    await taskDialog.waitFor();
    await taskDialog
      .getByRole("button", {
        name: /^To-dos & Notizen anzeigen · 1 offene To-dos$/,
      })
      .click();
    await list.waitFor();
    await list
      .getByRole("button", {
        name: "Eintrag bearbeiten: Arbeitspaket-To-do",
        exact: true,
      })
      .click();
    edit = page.getByRole("dialog", { name: "To-do bearbeiten", exact: true });
    await edit.waitFor();
    await page.keyboard.press("Escape");
    await edit.waitFor({ state: "hidden" });
    await expect(list).toBeVisible();
    await list.getByRole("button", { name: "Schließen", exact: true }).click();
    await expect(taskDialog).toBeVisible();
    await taskDialog
      .getByRole("button", { name: "Schließen", exact: true })
      .first()
      .click();
    await expect(taskDialog).toBeHidden();
    console.log(
      "PASS work package and phase source buttons and counters; source/editor dialog stacking retained",
    );

    await page
      .getByRole("link", { name: "To-Dos & Notizen", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Neues To-do", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("checkbox", { name: "Erledigte anzeigen", exact: true })
      .check();
    await expect(page.getByText(updated, { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Neue Notiz", exact: true }).click();
    edit = page.getByRole("dialog", { name: "Neue Notiz", exact: true });
    await edit
      .getByRole("textbox", { name: "Titel", exact: true })
      .fill("Freie Notiz");
    let posts = 0,
      release;
    const gate = new Promise((resolve) => (release = resolve));
    await page.route("**/api/project-work", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      posts++;
      await gate;
      await route.continue();
    });
    await edit.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(
      edit.getByRole("button", { name: "Speichern", exact: true }),
    ).toBeDisabled();
    await expect(
      edit.getByRole("button", { name: "Schließen", exact: true }),
    ).toBeDisabled();
    release();
    await edit.waitFor({ state: "hidden" });
    assert.equal(posts, 1);
    await expect(page.getByText("Freie Notiz", { exact: true })).toBeVisible();
    await page
      .getByRole("button", { name: "Archivieren: Freie Notiz", exact: true })
      .click();
    await page
      .getByRole("checkbox", { name: "Archiv anzeigen", exact: true })
      .check();
    await expect(page.getByText("Freie Notiz", { exact: true })).toBeVisible();
    await page
      .getByRole("button", {
        name: "Wiederherstellen: Freie Notiz",
        exact: true,
      })
      .click();
    await page
      .getByRole("checkbox", { name: "Archiv anzeigen", exact: true })
      .uncheck();
    await page
      .getByRole("button", { name: "Löschen: Freie Notiz", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "Bitte bestätigen", exact: true })
      .getByRole("button", { name: "Bestätigen", exact: true })
      .click();
    await expect(page.getByText("Freie Notiz", { exact: true })).toHaveCount(0);
    await page
      .getByRole("button", { name: "Neues To-do", exact: true })
      .click();
    edit = page.getByRole("dialog", { name: "Neues To-do", exact: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(
      edit.getByRole("button", { name: "Speichern", exact: true }),
    ).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      )
      .toBe(false);
    await page.screenshot({ path: "/tmp/phb-work-dialog-mobile.png" });
    await edit
      .getByRole("textbox", { name: "Titel", exact: true })
      .fill("Eingabe nach Fehler behalten");
    await page.unroute("**/api/project-work");
    await page.route("**/api/project-work", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({
            status: 500,
            json: { error: "Simulierter Speicherfehler" },
          })
        : route.continue(),
    );
    await edit.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(
      edit.getByText("Simulierter Speicherfehler", { exact: true }),
    ).toBeVisible();
    await expect(
      edit.getByRole("textbox", { name: "Titel", exact: true }),
    ).toHaveValue("Eingabe nach Fehler behalten");
    await expect(
      edit.getByRole("button", { name: "Speichern", exact: true }),
    ).toBeEnabled();
    await page.unroute("**/api/project-work");
    await edit.getByRole("button", { name: "Speichern", exact: true }).click();
    await edit.waitFor({ state: "hidden" });
    assert.deepEqual(errors, []);
    console.log(
      "PASS separate todo/note creation, shared central records, pending-write lock, error/retry, mobile layout and no page errors",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
