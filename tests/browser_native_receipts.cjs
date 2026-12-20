/* One focused integration check for the native collection / classic form boundary. */
const { chromium, expect } = require('../frontend/node_modules/@playwright/test');
const { skipProjectTour } = require("./browser_helpers.cjs");
const assert = require('node:assert/strict');
const base = process.env.PHB_TEST_URL;
if (!base) throw Error('Use a disposable PHB_TEST_URL.');
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ locale: 'de-DE' });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const created = await page.request.post(base + '/api/projects', { data: { title: 'Native Belegprüfung' } });
    const id = (await created.json()).project.id;
    await skipProjectTour(page.request, base, id);
    const upload = await page.request.post(base + '/api/receipts', { headers: { 'X-PHB-Project': String(id) }, multipart: {
      analysis_mode: 'none', file: { name: 'Prüfbeleg.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n% unanalysierter Testentwurf\n%%EOF') },
    } });
    assert.equal(upload.status(), 201, await upload.text());
    const receipt = (await upload.json()).id;
    await page.goto(base + '/p/' + id + '/belege');
    const card = page.locator('.receipt-native-card').filter({ hasText: 'Prüfbeleg.pdf' });
    await expect(card).toBeVisible();
    await card.click();
    // Existing receipts open as their own native subpage.
    await expect(page).toHaveURL(new RegExp('/p/' + id + '/belege/' + receipt + '$'));
    const back = page.getByRole('button', { name: 'Zurück zu Belegen', exact: true });
    await expect(page.getByRole('form', { name: 'Beleg bearbeiten' })).toBeVisible();
    await back.click();
    await expect(page).toHaveURL(new RegExp('/p/' + id + '/belege$'));
    // Reopening must not carry a stale URL or nested project prefix.
    await card.click();
    await expect(page).toHaveURL(new RegExp('/p/' + id + '/belege/' + receipt + '$'));
    await back.click();
    await expect(page).toHaveURL(new RegExp('/p/' + id + '/belege$'));
    // New receipts are entered in the upload dialog on the overview.
    await page.getByRole('button', { name: 'Kassenzettel erfassen', exact: true }).click();
    const uploadDialog = page.getByRole('dialog', { name: 'Kassenzettel hochladen' });
    await expect(uploadDialog).toBeVisible();
    await expect(page).toHaveURL(/receipt_kind=Kassenzettel/);
    await uploadDialog.getByRole('button', { name: 'Schließen' }).click();
    await expect(uploadDialog).toBeHidden();
    await expect(page).toHaveURL(new RegExp('/p/' + id + '/belege$'));
    assert.deepEqual(errors, []);
    console.log('PASS native receipt cards, project-scoped native detail, close/reopen URL cleanup and receipt-kind entry.');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
