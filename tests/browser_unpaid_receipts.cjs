const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const { skipProjectTour, clickInFrame } = require("./browser_helpers.cjs");
const assert=require('node:assert/strict');
const base=process.env.PHB_TEST_URL;
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  const page=await browser.newPage({locale:'de-DE',viewport:{width:1440,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  const owner=(await(await page.request.post(base+'/api/projects',{data:{title:'Offene Rechnungen'}})).json()).project.id,headers={'X-PHB-Project':String(owner)};await skipProjectTour(page.request,base,owner);
  async function api(method,path,data){const r=await page.request[method](base+path,{headers,data});assert(r.ok(),await r.text());return r.json();}
  async function receipt(name,paid=0,book=true){
   const r=await page.request.post(base+'/api/receipts',{headers,multipart:{analysis_mode:'none',file:{name:name+'.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n'+name)}}});assert(r.ok(),await r.text());const id=(await r.json()).id;
   await api('patch','/api/receipts/'+id,{supplier:name,invoice_number:name,document_date:'2026-11-04',gross_amount:119,paid_amount:paid,assignment_type:'Eigenleistung',book_now:book});return id;
  }
  const unpaid=await receipt('R-offen'),partial=await receipt('R-teilweise',20);await receipt('R-bezahlt',119);const draft=await receipt('R-Entwurf',0,false);
  await api('patch','/api/receipts/'+draft,{supplier:'Fachbetrieb für energetische Gebäudesanierung und moderne Haustechnik GmbH'});
  const canceled=await receipt('R-storniert');const preview=await api('get','/api/receipts/'+canceled+'/cancel-preview');await api('post','/api/receipts/'+canceled+'/cancel',{confirm:true,plan_digest:preview.plan_digest,reason:'Test'});
  const equity=(await api('post','/api/financing/equity',{name:'Baukonto',opening_balance:1000,reserve:0})).id;
  const assigned=await receipt('R-zugewiesen'),splitReceipt=await receipt('R-gemischt',119);
  await api('post','/api/financing/payments',{receipt_id:assigned,source:'equity',equity_id:equity,amount:119,payment_date:'2026-11-04'});
  await api('post','/api/financing/payments/assign',{receipt_id:splitReceipt,source:'equity',equity_id:equity,amount:99,payment_date:'2026-11-04'});
  await page.goto(base+'/p/'+owner+'/eigenleistungen');
  await page.getByRole('button',{name:'Offene Rechnungen: 2',exact:true}).click();
  const modal=page.getByRole('dialog',{name:'Offene Rechnungen',exact:true});await expect(modal).toBeVisible();
  await page.screenshot({path:'/tmp/phb-unpaid-receipts-desktop.png'});
  await page.setViewportSize({width:390,height:844});await expect(modal.getByRole('button',{name:'Schließen',exact:true})).toBeInViewport();
  await expect.poll(()=>page.locator('html').evaluate(node=>node.scrollWidth<=innerWidth+1)).toBe(true);
  await page.screenshot({path:'/tmp/phb-unpaid-receipts-mobile.png'});await page.setViewportSize({width:1440,height:1000});
  await expect(modal.getByText('R-offen',{exact:true})).toBeVisible();await expect(modal.getByText('R-teilweise',{exact:true})).toBeVisible();await expect(modal).not.toContainText('R-storniert');await expect(modal).not.toContainText('R-Entwurf');await expect(modal).not.toContainText('R-bezahlt');await expect(modal).toContainText('99,00');
  await modal.getByRole('button',{name:'Rechnung R-offen bezahlen',exact:true}).click();
  // Paying opens the receipt subpage directly on its payment panel.
  const frame=page.frameLocator('.frame-slot:not([hidden]) > iframe[title="Belegdetails"]:not([hidden])'),confirm=frame.locator('dialog.phb-messagebox');
  await expect(page).toHaveURL(new RegExp('/belege/'+unpaid+'\\?financing=1$'));
  await expect(frame.locator('#receiptPaymentsPanel')).toBeVisible();
  await clickInFrame(frame.locator('#submitReceiptPayment'));await clickInFrame(confirm.getByRole('button',{name:'Bestätigen',exact:true}));
  await expect(page.getByRole('button',{name:'Offene Rechnungen: 1',exact:true})).toBeVisible();
  await expect(frame.locator('#receiptPaymentMessage')).toHaveText('Zahlung gespeichert.');
  await clickInFrame(frame.locator('#closeReceiptWorkflow'));await expect(page).toHaveURL(base+'/p/'+owner+'/belege');
  // Native overview cards: date in the footer, equal heights, red hint for unassigned payments.
  const card=name=>page.locator('.receipt-native-card').filter({has:page.getByText(name,{exact:true})});
  await expect(card('R-offen').locator('.receipt-native-date')).toHaveText('04.11.2026');
  assert(await page.locator('.receipt-native-card').evaluateAll(cards=>new Set(cards.map(card=>Math.round(card.getBoundingClientRect().height))).size===1),'Alle Belegkacheln sind gleich hoch.');
  for(const name of ['R-zugewiesen','R-storniert'])await expect(card(name)).not.toContainText('Nicht zugewiesen');
  for(const name of ['R-offen','R-teilweise','R-gemischt'])await expect(card(name)).toContainText('Nicht zugewiesen');
  const persisted=(await api('get','/api/receipts')).receipts;assert.equal(persisted.find(row=>row.id===assigned).payment_assignment,'Zugewiesen');assert.equal(persisted.find(row=>row.id===splitReceipt).payment_assignment,'Teilweise zugewiesen');
  await page.locator('.receipt-native-grid').screenshot({path:'/tmp/phb-receipt-unassigned.png'});
  await page.getByRole('button',{name:'Offene Rechnungen: 1',exact:true}).click();await modal.getByRole('button',{name:'Rechnung R-teilweise bezahlen',exact:true}).click();await expect(frame.locator('#receiptPaymentsPanel')).toBeVisible();
  await clickInFrame(frame.locator('#submitReceiptPayment'));await clickInFrame(confirm.getByRole('button',{name:'Bestätigen',exact:true}));await expect(page.getByRole('button',{name:/Offene Rechnungen:/})).toHaveCount(0);await expect(frame.locator('#receiptPaymentMessage')).toHaveText('Zahlung gespeichert.');await clickInFrame(frame.locator('#closeReceiptWorkflow'));
  const other=(await(await page.request.post(base+'/api/projects',{data:{title:'Anderes Projekt'}})).json()).project.id;await skipProjectTour(page.request,base,other);await page.goto(base+'/p/'+other+'/belege');await expect(page.getByRole('button',{name:/Offene Rechnungen:/})).toHaveCount(0);
  // Dates follow the app's display setting, not the browser locale.
  const english=await browser.newContext({locale:'en-US'}),englishPage=await english.newPage();await englishPage.goto(base+'/p/'+owner+'/belege');
  await expect(englishPage.locator('.receipt-native-card').filter({has:englishPage.getByText('R-offen',{exact:true})}).locator('.receipt-native-date')).toHaveText('04.11.2026');await english.close();
  assert.deepEqual(errors,[]);console.log('PASS project-scoped unpaid counter, partials, excluded drafts/cancellations, direct payment navigation, live disappearance after payment, URL cleanup and German/US dates in unchanged card size.');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
