const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const { skipProjectTour, clickInFrame } = require("./browser_helpers.cjs");
const assert=require('node:assert/strict');
const base=process.env.PHB_TEST_URL;
if(!base)throw Error('Use dev/ui_browser_smoke.py.');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  const owner=(await(await page.request.post(base+'/api/projects',{data:{title:'Dialognavigation'}})).json()).project.id;
  await skipProjectTour(page.request,base,owner);
  const headers={'X-PHB-Project':String(owner)};
  const path=p=>base+'/p/'+owner+p;
  async function post(url,data){const response=await page.request.post(base+url,{headers,data});assert(response.ok(),await response.text());return response.json();}
  const offer=(await post('/api/offers/manual',{vendor:'Navigation GmbH',gross:100,category:'Elektro'})).offer;
  const plan=(await post('/api/self-work',{title:'Navigation testen'})).plan;
  const task=(await post('/api/tasks',{code:'N1',name:'Dialogtest',trade:'Elektro',duration:1})).id;
  const phase=(await post('/api/phases',{title:'Testphase',start_date:'2026-11-01'})).phase.id;
  const loan=(await post('/api/financing/loans',{name:'Testkredit',principal:1000,interest_rate:3,monthly_payment:10,initial_repayment_rate:2,extra_repayment_pct:0})).id;
  const funding=(await post('/api/funding',{name:'Testförderung',expected:50})).id;
  const upload=await page.request.post(base+'/api/receipts',{headers,multipart:{analysis_mode:'local',file:{name:'navigation.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\nNavigation')}}});
  assert.equal(upload.status(),201,await upload.text());const rid=(await upload.json()).id;
  await page.goto(path('/belege'));
  const receipts=page.frameLocator('.frame-slot:not([hidden]) > iframe[title="Belegdetails"]:not([hidden])');
  const card=page.locator('.receipt-native-card').filter({hasText:'navigation.pdf'});
  const detail=path('/belege/'+rid);
  const notes=receipts.locator('#review [name=notes]');
  async function fillNotes(text){
   await receipts.locator('#receiptNotesDetails summary').evaluate(n=>{if(!n.parentElement.open)n.click();});
   await notes.fill(text);
  }
  await card.click();
  await expect(page).toHaveURL(detail);
  await fillNotes('Gespeicherte Firma');
  await clickInFrame(receipts.locator('#saveReceiptDraft'));
  await expect(receipts.locator('#message')).toContainText('Entwurf gespeichert.');
  await receipts.locator('#review').evaluate(()=>{window.navigationSentinel='preserve-frame';});
  await clickInFrame(receipts.locator('#closeReceiptWorkflow'));
  await expect(page).toHaveURL(path('/belege'));
  // A response arriving after the close must not reopen its former editor.
  await card.click();await expect(page).toHaveURL(detail);
  let release;const held=new Promise(resolve=>{release=resolve;});
  const editorURL=new RegExp('/api/receipts/'+rid+'/editor(?:\\?.*)?$');
  await page.route(editorURL,async route=>{
   if(route.request().method()==='GET'){await held;await route.continue();}else await route.continue();
  });
  const refreshRequest=page.waitForRequest(r=>editorURL.test(r.url())&&r.method()==='GET');
  // The detail frame may be torn down on close, so the held refresh may never resolve in it.
  const refreshed=receipts.locator('#review').evaluate(()=>window.PHBPageRefresh()).catch(()=>{});
  // The subpage hides its back button while it reloads, so leave through the navigation.
  await refreshRequest;await page.getByRole('link',{name:'Rechnungen & Belege',exact:true}).click();
  await expect(page).toHaveURL(path('/belege'));release();await refreshed;
  await page.unroute(editorURL);
  await expect(page.locator('.receipt-native-grid')).toBeVisible();
  await expect(page).toHaveURL(path('/belege'));
  await page.getByRole('link',{name:'Eigenleistungen',exact:true}).click();
  await page.getByRole('link',{name:'Rechnungen & Belege',exact:true}).click();
  await expect(card).toBeVisible();
  await expect(page).toHaveURL(path('/belege'));
  // A deliberate deep link still opens, including repeated links to the same cached source.
  await page.goto(path('/belege?receipt_id='+rid));
  await expect(page).toHaveURL(detail);
  await expect(receipts.locator('#review')).toBeVisible();
  await clickInFrame(receipts.locator('#closeReceiptWorkflow'));await expect(page).toHaveURL(path('/belege'));
  await page.evaluate(rid=>window.PHBReactBridge.navigate('/belege?receipt_id='+rid),rid);
  await expect(page).toHaveURL(detail);
  await expect(receipts.locator('#review')).toBeVisible();
  await clickInFrame(receipts.locator('#closeReceiptWorkflow'));await expect(page).toHaveURL(path('/belege'));
  // Declining the dirty guard must retain the URL and editor.
  await card.click();await expect(page).toHaveURL(detail);
  await fillNotes('Ungespeichert');
  await clickInFrame(receipts.locator('#closeReceiptWorkflow'));
  const confirm=receipts.locator('dialog.phb-messagebox');
  await clickInFrame(confirm.getByRole('button',{name:'Abbrechen',exact:true}));
  await expect(page).toHaveURL(detail);
  await expect(notes).toHaveValue('Ungespeichert');
  await clickInFrame(receipts.locator('#closeReceiptWorkflow'));await clickInFrame(confirm.getByRole('button',{name:'Bestätigen',exact:true}));
  await expect(page).toHaveURL(path('/belege'));
  await card.click();await expect(page).toHaveURL(detail);
  await page.getByRole('link',{name:'Eigenleistungen',exact:true}).click();
  await page.getByRole('link',{name:'Rechnungen & Belege',exact:true}).click();
  await expect(card).toBeVisible();
  await expect(page).toHaveURL(path('/belege'));
  for(const [route,title,dialog,close,key,id] of [
   ['/finanzierung','Kredite & Eigenkapital','#loanDialog','#closeLoan','loan_id',loan],
   ['/','Kalender','#overlay','#closeTask','task_id',task],
   ['/','Kalender','#phaseDialog','#closePhaseDialog','phase_id',phase],
  ]){
   await page.goto(path(route+'?'+key+'='+id));
   const frame=page.frameLocator('iframe[title="'+title+'"]:not([hidden])');
   await expect(frame.locator(dialog)).toBeVisible();await clickInFrame(frame.locator(close));
   await expect(page).toHaveURL(route==='/'?base+'/p/'+owner:path(route));await expect(frame.locator(dialog)).not.toBeVisible();
   await page.reload();await expect(frame.locator(dialog)).not.toBeVisible();
  }
  // Offer deep links redirect to the offer subpage; closing it returns to the list.
  await page.goto(path('/angebote?offer_id='+offer.id));
  await expect(page).toHaveURL(path('/angebote/'+offer.id));
  const offerFrame=page.frameLocator('.frame-slot:not([hidden]) > iframe[title="Angebotsdetails"]:not([hidden])');
  await expect(offerFrame.locator('#offerEditDialog')).toBeVisible();
  await clickInFrame(offerFrame.locator('#closeOfferEdit'));
  await expect(page).toHaveURL(path('/angebote'));
  await page.reload();await expect(page).toHaveURL(path('/angebote'));
  for(const [route,key,id] of [['/eigenleistungen','plan_id',plan.id],['/energieplanung','funding_id',funding],['/stammdaten','new_company',1],['/dokumente','upload',1]]){
   await page.goto(path(route+'?'+key+'='+id));
   const dialog=page.getByRole('dialog');await expect(dialog).toBeVisible();
   await dialog.getByRole('button',{name:'Schließen',exact:true}).click();
   await expect(page).toHaveURL(path(route));await page.reload();await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await page.goto(path('/stammdaten?new_company=1&receipt_id='+rid+'#firmen'));
  await page.getByRole('dialog').getByRole('button',{name:'Schließen',exact:true}).click();
  await expect(page).toHaveURL(path('/stammdaten#firmen'));
  await page.goto(path('/stammdaten?new_company=1&receipt_id='+rid+'#firmen'));
  const company=page.getByRole('dialog');
  await company.getByRole('textbox',{name:'Firmenname',exact:true}).fill('Neue Lieferfirma');
  await company.getByRole('button',{name:'Speichern',exact:true}).click();
  await expect(page).toHaveURL(new RegExp('/belege/'+rid+'\\?new_company_id=\\d+'));
  await expect(receipts.locator('#review')).toBeVisible();
  await expect(receipts.locator('#receiptAssignmentType')).toHaveValue('Betrieb');
  await clickInFrame(receipts.locator('#saveReceiptDraft'));
  await expect(receipts.locator('#message')).toContainText('Entwurf gespeichert.');
  await clickInFrame(receipts.locator('#closeReceiptWorkflow'));
  await expect(page).toHaveURL(path('/belege'));
  assert.deepEqual(errors,[]);
  console.log('PASS dialog URL cleanup, saved receipt navigation, cached frame reuse, repeated deep links, dirty cancellation and all primary page entry points.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
