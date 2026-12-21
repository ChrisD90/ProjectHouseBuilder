/* Technical layout checks for the project and receipt cards in light/dark at 390 and 1440 px. */
const {
  test,
  expect,
} = require("../../frontend/node_modules/@playwright/test");
const {
  useTheme,
  expectPage,
  expectCard,
  expectFullText,
  expectReadable,
} = require("./layout.cjs");
for (const theme of ["light", "dark"])
  for (const width of [390, 1440]) {
    test(`project card ${theme} ${width}`, async ({ page }) => {
      await useTheme(page, theme, width);
      await page.goto("/");
      await expect(
        page.getByRole("heading", { name: "Deine Projekte", exact: true }),
      ).toBeVisible();
      await expectPage(page, theme);
      const card = page.locator(".paper").first();
      await expectCard(card);
      const title = card.getByRole("heading", { level: 2 });
      await expect(title).toBeVisible();
      await expectReadable(title);
      for (const label of ["Arbeitspakete", "Kostenprognose", "Offene To-dos"])
        await expectFullText(card.getByText(label, { exact: true }), label);
      const open = card.getByText("Projekt öffnen →", { exact: true });
      await expectFullText(open, "Projekt öffnen →");
      await expectReadable(open, 3);
      // Card actions sit on one row at the top, above the title.
      const actions = card.getByRole("button", {
        name: /^Projekt (bearbeiten|archivieren|löschen): /,
      });
      await expect(actions).toHaveCount(3);
      const titleBox = await title.boundingBox();
      for (const box of await Promise.all(
        (await actions.all()).map((x) => x.boundingBox()),
      ))
        expect(box.y + box.height).toBeLessThanOrEqual(titleBox.y + 1);
    });
    test(`receipt tools ${theme} ${width}`, async ({ page }) => {
      await useTheme(page, theme, width);
      // A route fixture makes the checks independent of OCR, dates and random record IDs.
      await page.route("**/api/receipts*", async (route) => {
        if (new URL(route.request().url()).pathname != "/api/receipts")
          return route.continue();
        await route.fulfill({
          json: {
            categories: ["Dach", "Sonstiges"],
            trades: [],
            drafts: 0,
            booked_gross: 1250,
            paid: 1250,
            receipts: [
              {
                id: 7101,
                supplier: "Musterbetrieb Dach & Holz",
                filename: "Musterrechnung.pdf",
                invoice_number: "R-100",
                status: "Gebucht",
                gross_amount: 1250,
                counted_amount: 1250,
                paid_amount: 1250,
                category: "Dach",
                assignment_type: "Eigenleistung",
                document_date: "2026-01-15",
                labor_amount: 250,
                labor_source: "Manuell",
                payment_assignment: "Zugewiesen",
                unassigned_amount: 0,
              },
            ],
          },
        });
      });
      await page.goto("/p/1/belege");
      const card = page.locator(".receipt-native-card").first();
      await expectPage(page, theme);
      await expectCard(card);
      const status = card.getByText("Gebucht", { exact: true });
      const todo = card.getByRole("button", {
        name: /^To-dos & Notizen anzeigen/,
      });
      const supplier = card.getByText("Musterbetrieb Dach & Holz", {
        exact: true,
      });
      const amount = card.getByText(/^1\.250,00\s€$/);
      const date = card.locator(".receipt-native-date");
      await expectFullText(status, "Gebucht");
      await expectFullText(amount, /^1\.250,00\s€$/);
      await expectFullText(date, "15.01.2026");
      await expectFullText(
        card.getByText(/^Lohnkosten: 250,00\s€$/),
        /^Lohnkosten: 250,00\s€$/,
      );
      await expect(supplier).toBeVisible();
      await expect(
        card.getByText("Nicht zugewiesen", { exact: true }),
      ).toHaveCount(0);
      await expectReadable(supplier);
      await expectReadable(amount);
      await expectReadable(date, 3);
      // Status left, to-do button right on the top row; the date sits in the bottom row.
      const [statusBox, todoBox, supplierBox, dateBox, cardBox] =
        await Promise.all(
          [status, todo, supplier, date, card].map((x) => x.boundingBox()),
        );
      expect(todoBox.x).toBeGreaterThan(statusBox.x + statusBox.width);
      expect(
        Math.abs(
          todoBox.y + todoBox.height / 2 - (statusBox.y + statusBox.height / 2),
        ),
      ).toBeLessThan(todoBox.height);
      expect(todoBox.x + todoBox.width).toBeLessThanOrEqual(
        cardBox.x + cardBox.width,
      );
      expect(supplierBox.y).toBeGreaterThan(statusBox.y + statusBox.height - 1);
      expect(dateBox.y).toBeGreaterThan(supplierBox.y + supplierBox.height - 1);
      expect(dateBox.x + dateBox.width).toBeLessThanOrEqual(
        cardBox.x + cardBox.width,
      );
    });
  }
