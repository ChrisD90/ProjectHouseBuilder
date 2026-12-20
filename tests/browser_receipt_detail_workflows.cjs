// Native receipt detail page: every booking and payment path through the UI, checked against the API.
const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const { skipProjectTour } = require("./browser_helpers.cjs");
const assert=require('node:assert/strict');
const base=process.env.PHB_TEST_URL;
if(!base)throw Error('Use dev/ui_browser_smoke.py.');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  const page=await browser.newPage({locale:'de-DE',viewport:{width:1440,height:1000}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const owner=(await(await page.request.post(base+'/api/projects',{data:{title:'Belegdetails'}})).json()).project.id;
  await skipProjectTour(page.request,base,owner);
  const headers={'X-PHB-Project':String(owner)};
  async function api(method,path,data){const r=await page.request[method](base+path,{headers,data});assert(r.ok(),await r.text());return r.json();}
  const receipt=async()=>api('get','/api/receipts/'+rid);
  const available=async()=>(await api('get','/api/financing')).equity[0].balance.available;
  await api('post','/api/contractors',{name:'Elektro Muster',trade:'Elektro'});
  await api('post','/api/financing/equity',{name:'Baukonto',opening_balance:300,reserve:0});
  const upload=await page.request.post(base+'/api/receipts',{headers,multipart:{analysis_mode:'none',file:{name:'rechnung.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\nRechnung')}}});
  assert(upload.ok(),await upload.text());const rid=(await upload.json()).id;
  const confirm=page.getByRole('dialog',{name:'Bitte bestätigen'});
  const form=page.getByRole('form',{name:'Beleg bearbeiten'});
  const field=name=>form.getByRole('textbox',{name,exact:true});
  const status=text=>page.getByRole('status').filter({hasText:text});
  async function choose(name,option){await field(name).click();await page.getByRole('option',{name:option,exact:true}).click();}
  async function more(item){await form.getByRole('button',{name:'Mehr',exact:true}).click();await page.getByRole('menuitem',{name:item,exact:true}).click();}
  await page.goto(base+'/p/'+owner+'/belege/'+rid);
  await expect(page.getByRole('heading',{level:1})).toHaveText('Rechnung prüfen');
  await expect(page.getByLabel('Vorschau des Originalbelegs')).toBeVisible();

  // A booking needs an attribution; the draft stays untouched.
  await field('Rechnungsdatum').fill('2026-11-03');
  await field('Bruttobetrag (€)').fill('200');
  await expect(field('Nettobetrag (€)')).toHaveValue('168,07');
  await form.getByRole('button',{name:'Buchen & weiter',exact:true}).click();
  await expect(status('Bitte zuerst ein Angebot oder einen Betrieb zuordnen.')).toBeVisible();
  assert.equal((await receipt()).status,'Entwurf');
  // Unsaved input blocks leaving the page.
  await page.getByRole('button',{name:'Zurück zu Belegen',exact:true}).click();
  await expect(confirm).toContainText('Ungespeicherte Änderungen verwerfen');
  await confirm.getByRole('button',{name:'Abbrechen',exact:true}).click();
  await expect(page).toHaveURL(new RegExp('/belege/'+rid+'$'));
  await choose('Zuordnungsart','Betrieb / Handwerker');
  await choose('Betrieb','Elektro Muster');
  await expect(field('Gewerk (optional)')).toHaveValue('Elektro');
  await form.getByRole('button',{name:'Entwurf zwischenspeichern',exact:true}).click();
  await expect(status('Entwurf gespeichert.')).toBeVisible();
  let saved=await receipt();
  assert.deepEqual([saved.status,saved.assignment_type,saved.supplier,saved.gross_amount,saved.net_amount,saved.vat_amount],['Entwurf','Betrieb','Elektro Muster',200,168.07,31.93]);

  // Book, then pay partly without a source and the rest from equity.
  await form.getByRole('button',{name:'Buchen & weiter',exact:true}).click();
  await expect(confirm).toContainText('Es wird noch keine Zahlung erfasst');
  await confirm.getByRole('button',{name:'Bestätigen',exact:true}).click();
  const payments=page.getByRole('region',{name:'Zahlung',exact:true});
  const pay=payments.getByRole('form',{name:'Zahlung buchen'});
  await expect(payments.getByRole('heading',{name:'Zahlung erfassen'})).toBeVisible();
  saved=await receipt();assert.equal(saved.status,'Gebucht');assert.equal(saved.paid_amount,0);
  await expect(pay.getByRole('textbox',{name:'Zahlungsbetrag (€)'})).toHaveValue('200');
  await pay.getByRole('textbox',{name:'Zahlungsbetrag (€)'}).fill('80');
  await pay.getByRole('button',{name:'Zahlung buchen',exact:true}).click();
  await expect(confirm).toContainText('Finanzierung nicht zugewiesen');
  await confirm.getByRole('button',{name:'Bestätigen',exact:true}).click();
  await expect(status('Zahlung gespeichert.')).toBeVisible();
  assert.equal((await receipt()).paid_amount,80);
  await expect(pay.getByRole('textbox',{name:'Zahlungsbetrag (€)'})).toHaveValue('120');
  await pay.getByRole('textbox',{name:'Finanzierungsart'}).click();await page.getByRole('option',{name:'Eigenkapital',exact:true}).click();
  await expect(pay.getByRole('textbox',{name:'Konto / Kredit'})).toHaveValue(/^Baukonto · 300,00/);
  await pay.getByRole('textbox',{name:'Zahlungsbetrag (€)'}).fill('150');
  await expect(pay).toContainText(/Höchstens 120,00\s€ verfügbar/);
  await expect(pay.getByRole('button',{name:'Zahlung buchen',exact:true})).toBeDisabled();
  await pay.getByRole('textbox',{name:'Zahlungsbetrag (€)'}).fill('120');
  await pay.getByRole('button',{name:'Zahlung buchen',exact:true}).click();
  await confirm.getByRole('button',{name:'Bestätigen',exact:true}).click();
  await expect(payments.getByRole('heading',{name:'Zahlungen & Finanzierung'})).toBeVisible();
  saved=await receipt();assert.equal(saved.paid_amount,200);assert.equal(saved.unassigned_amount,80);assert.equal(await available(),180);

  // Assign the source-free payment later, then detach it again: the invoice stays paid.
  const history=payments.getByLabel('Erfasste Zahlungen',{exact:true});
  await history.getByRole('button',{name:'Finanzierung zuordnen',exact:true}).click();
  await expect(pay.getByRole('textbox',{name:'Zahlungsbetrag (€)'})).toHaveValue('80');
  await pay.getByRole('button',{name:'Zuordnung speichern',exact:true}).click();
  await expect(confirm).toContainText('Keine erneute Zahlung');
  await confirm.getByRole('button',{name:'Bestätigen',exact:true}).click();
  await expect(status('Zuordnung gespeichert.')).toBeVisible();
  saved=await receipt();assert.equal(saved.paid_amount,200);assert.equal(saved.unassigned_amount,0);assert.equal(await available(),100);
  await history.locator('.phb-list-row').filter({hasText:/^80,00/}).getByRole('button',{name:'Zuordnung lösen',exact:true}).click();
  await confirm.getByRole('button',{name:'Bestätigen',exact:true}).click();
  await expect(status('Zuordnung gelöst.')).toBeVisible();
  saved=await receipt();assert.equal(saved.paid_amount,200);assert.equal(saved.unassigned_amount,80);assert.equal(await available(),180);

  // Unbooking is refused while payments exist; a lower amount than paid is refused too.
  await page.getByRole('tab',{name:'Rechnungsdaten'}).click();
  await more('Buchung zurücknehmen');await confirm.getByRole('button',{name:'Bestätigen',exact:true}).click();
  await expect(status('Zuerst Zahlungen')).toBeVisible();
  await field('Bruttobetrag (€)').fill('150');
  await form.getByRole('button',{name:'Speichern',exact:true}).click();
  await expect(page.getByRole('status').filter({hasText:/überschreiten/})).toBeVisible();
  saved=await receipt();assert.equal(saved.status,'Gebucht');assert.equal(saved.gross_amount,200);
  await field('Bruttobetrag (€)').fill('200');
  await expect(page.getByRole('tab',{name:'Zahlung'})).toBeEnabled();

  // Cancel the invoice with its payments, then restore both together.
  await more('Rechnung stornieren');
  const cancel=page.getByRole('dialog',{name:'Rechnung stornieren'});
  await expect(cancel).toContainText(/Zahlungsvermerke über 200,00\s€/);
  await cancel.getByRole('textbox',{name:'Grund (optional)'}).fill('Doppelt erfasst');
  await cancel.getByRole('button',{name:'Rechnung und Zahlungsvermerke stornieren'}).click();
  await expect(cancel).toBeHidden();
  await expect(page.getByRole('heading',{level:1})).toHaveText('Stornierte Rechnung');
  await expect(form).toContainText('Grund: Doppelt erfasst');
  saved=await receipt();assert.equal(saved.status,'Storniert');assert.equal(saved.paid_amount,0);assert.equal(await available(),300);
  await more('Storno zurücknehmen');
  await expect(confirm).toContainText(/200,00\s€ Zahlungsstand/);
  await confirm.getByRole('button',{name:'Bestätigen',exact:true}).click();
  await expect(page.getByRole('heading',{level:1})).toHaveText('Gebuchte Rechnung');
  saved=await receipt();assert.equal(saved.status,'Gebucht');assert.equal(saved.paid_amount,200);assert.equal(await available(),180);

  // Undo both payments, unbook and delete the draft.
  await form.getByRole('button',{name:'Zahlungen ansehen',exact:true}).click();
  for(let i=0;i<2;i++){
   await history.getByRole('button',{name:'Zahlung zurücknehmen',exact:true}).first().click();
   await confirm.getByRole('button',{name:'Bestätigen',exact:true}).click();
   await expect(status('Zahlung zurückgenommen.')).toBeVisible();
  }
  saved=await receipt();assert.equal(saved.paid_amount,0);assert.equal(await available(),300);
  await page.getByRole('tab',{name:'Rechnungsdaten'}).click();
  await more('Buchung zurücknehmen');await confirm.getByRole('button',{name:'Bestätigen',exact:true}).click();
  await expect(page.getByRole('heading',{level:1})).toHaveText('Rechnung prüfen');
  await form.getByRole('button',{name:'Entwurf löschen',exact:true}).click();
  await confirm.getByRole('button',{name:'Bestätigen',exact:true}).click();
  await expect(page).toHaveURL(new RegExp('/p/'+owner+'/belege$'));
  assert.equal((await page.request.get(base+'/api/receipts/'+rid,{headers})).status(),404);
  assert.deepEqual(errors,[]);
  console.log('PASS receipt detail: attribution check, draft save, booking, partial and funded payments, later assignment, refused unbooking, cancellation and reversal, undo and draft deletion.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
