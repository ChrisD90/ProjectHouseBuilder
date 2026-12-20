const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const { skipProjectTour, clickInFrame } = require("./browser_helpers.cjs");
const assert=require('node:assert/strict');
const base=process.env.PHB_TEST_URL;
if(!base)throw Error('Use dev/ui_browser_smoke.py.');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 const page=await browser.newPage({locale:'de-DE'}),errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 try{
  const owner=(await(await page.request.post(base+'/api/projects',{data:{title:'Rechnung oder Kassenzettel'}})).json()).project.id;await skipProjectTour(page.request,base,owner);
  const headers={'X-PHB-Project':String(owner)};
  async function get(path){return(await page.request.get(base+path,{headers})).json();}
  async function post(path,data){const response=await page.request.post(base+path,{headers,data});assert(response.ok(),await response.text());return response.json();}
  const vendor=(await post('/api/contractors',{name:'Baumarkt Test',trade:'Sonstiges'})).contractor.id;
  const equity=(await post('/api/financing/equity',{name:'Baukonto',opening_balance:500,reserve:0})).id;
  const task=(await post('/api/tasks',{code:'E1',name:'Streichen',trade:'Maler & Lackierer',duration:1})).id;
  const plan=(await post('/api/self-work',{title:'Zimmer streichen',task_id:task})).plan.id;
  async function upload(kind,extra={}){
   const response=await page.request.post(base+'/api/receipts',{headers,multipart:{analysis_mode:'none',receipt_kind:kind,...extra,file:{name:kind+'.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n'+kind)}}});
   assert.equal(response.status(),201,await response.text());return(await response.json()).id;
  }
  const invoice=await upload('Rechnung'),till=await upload('Kassenzettel',{self_work_id:String(plan)});
  for(const [id,date] of [[invoice,'2025-11-04'],[till,'2026-11-04']]){
   const response=await page.request.patch(base+'/api/receipts/'+id,{headers,data:{document_date:date}});assert(response.ok(),await response.text());
  }
  await page.goto(base+'/p/'+owner+'/belege');
  // The overview is a native page; filters are Mantine selects that persist per view.
  const toolbar=page.locator('.receipt-native-toolbar'),cards=page.locator('.receipt-native-card');
  const choose=async(name,option)=>{await toolbar.getByRole('textbox',{name,exact:true}).click();await page.getByRole('option',{name:option,exact:true}).click();};
  const compactFilters=async()=>{
   const controls=await toolbar.locator('input:not([type=hidden])').evaluateAll(nodes=>nodes.map(node=>{const rect=node.getBoundingClientRect();return {y:rect.y,height:rect.height};}));
   assert.equal(controls.length,7,'Suche, fünf Filter und Sortierung');
   assert(controls.every(control=>Math.abs(control.y-controls[0].y)<1&&control.height<=35),'Alle Such- und Filterfelder bleiben in einer kompakten Zeile: '+JSON.stringify(controls));
  };
  await expect(cards).toHaveCount(2);
  await compactFilters();
  assert(await cards.evaluateAll(nodes=>new Set(nodes.map(node=>node.getBoundingClientRect().height)).size===1),'Alle Belegkacheln haben dieselbe Höhe.');
  await choose('Belegart','Kassenzettel');
  await expect(cards).toHaveCount(1);await expect(cards).toContainText('Kassenzettel.pdf');
  await choose('Belegjahr','2025');
  await expect(cards).toHaveCount(0);
  await choose('Belegjahr','2026');
  await expect(cards).toHaveCount(1);
  await choose('Lohnkosten','Mit Lohnkosten');
  await expect(cards).toHaveCount(0);
  await choose('Lohnkosten','Alle Lohnanteile');
  await choose('Belegart','Rechnung');
  await expect(cards).toHaveCount(0);
  await choose('Belegjahr','2025');
  await expect(cards).toHaveCount(1);await expect(cards).toContainText('Rechnung.pdf');
  await toolbar.getByRole('textbox',{name:'Rechnung suchen'}).fill('nicht vorhanden');
  await expect(cards).toHaveCount(0);
  await toolbar.getByRole('textbox',{name:'Rechnung suchen'}).fill('');
  await choose('Belegjahr','Alle Jahre');
  await choose('Belegart','Kassenzettel');
  await page.reload();
  await expect(toolbar.getByRole('textbox',{name:'Belegart',exact:true})).toHaveValue('Kassenzettel');
  await expect(cards).toHaveCount(1);
  await page.setViewportSize({width:390,height:844});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Kein seitliches Scrollen der Seite auf dem Handy.');
  await page.screenshot({path:'/tmp/phb-receipt-kind-filter-mobile.png'});
  await page.setViewportSize({width:1280,height:900});
  await choose('Belegart','Alle Belegarten');
  await expect(cards).toHaveCount(2);
  await page.screenshot({path:'/tmp/phb-receipt-kind-filter.png'});
  // Each receipt is reviewed on its own native subpage.
  const form=page.getByRole('form',{name:'Beleg bearbeiten'}),title=page.getByRole('heading',{level:1});
  const field=name=>form.getByRole('textbox',{name,exact:true});
  const confirm=page.getByRole('dialog',{name:'Bitte bestätigen'});
  const status=text=>page.getByRole('status').filter({hasText:text});
  const choose2=async(name,option)=>{const item=page.getByRole('option',{name:option,exact:true});await expect(async()=>{await field(name).click();await expect(item).toBeVisible({timeout:1000});}).toPass();await item.click();};
  // Chromium's PDF viewer takes focus once the preview loaded, which would close an open dropdown.
  const open=async id=>{await page.goto(base+'/p/'+owner+'/belege/'+id);await expect(form).toBeVisible();await page.waitForFunction(()=>document.activeElement?.tagName==='IFRAME',null,{timeout:5000}).catch(()=>{});};
  const close=async()=>{await page.getByRole('button',{name:'Zurück zu Belegen',exact:true}).click();await expect(page).toHaveURL(new RegExp('/p/'+owner+'/belege$'));};
  await open(invoice);await expect(title).toHaveText('Rechnung prüfen');await close();
  await open(till);
  await expect(title).toHaveText('Kassenzettel prüfen');
  await expect(field('Zuordnungsart')).toHaveValue('Eigenleistung / Material');
  await choose2('Firma aus Stammdaten','Baumarkt Test');
  await expect(field('Zuordnungsart')).toHaveValue('Eigenleistung / Material');
  await expect(field('Eigenleistung')).toHaveValue('Zimmer streichen');
  await expect(field('Gewerk (optional)')).toHaveValue('Maler & Lackierer');
  await field('Rechnungsdatum').fill('2026-11-04');
  await choose2('USt-Satz','19 % (Regelsatz)');await field('Bruttobetrag (€)').fill('119,00');
  await form.getByRole('button',{name:'Entwurf zwischenspeichern',exact:true}).click();
  await expect(status('Entwurf gespeichert.')).toBeVisible();
  let saved=await get('/api/receipts/'+till);
  assert.equal(saved.kind,'Kassenzettel');assert.equal(saved.assignment_type,'Eigenleistung');assert.equal(saved.contractor_id,null);assert.equal(saved.self_work_id,plan);
  await close();await open(invoice);await close();await open(till);
  await expect(field('Firma aus Stammdaten')).toHaveValue('Baumarkt Test');
  await expect(field('Finanzierungsquelle')).toHaveValue(/Baukonto/);
  await form.getByRole('button',{name:'Kassenzettel buchen',exact:true}).click();await expect(confirm).toContainText('beim Einkauf bezahlt');
  await confirm.getByRole('button',{name:'Bestätigen',exact:true}).click();
  await expect(title).toHaveText('Gebuchter Kassenzettel');
  await close();await open(till);
  await expect(title).toHaveText('Gebuchter Kassenzettel');
  await expect(form.getByRole('button',{name:'Kassenzettel buchen',exact:true})).toHaveCount(0);
  await field('Rechnungs- / Bonnummer').fill('BON-1');
  await form.getByRole('button',{name:'Speichern',exact:true}).click();await expect(status('Gespeichert.')).toBeVisible();
  let finance=await get('/api/financing');
  assert.equal(finance.payments.filter(payment=>payment.receipt_id===till).length,1);
  assert.equal(finance.equity.find(account=>account.id===equity).balance.available,381);
  await close();await open(invoice);
  await choose2('Abrechnungsart','Abschlagsrechnung');
  await choose2('Belegart','Kassenzettel');
  await expect(title).toHaveText('Kassenzettel prüfen');
  await form.getByRole('button',{name:'Weitere Angaben anzeigen'}).click();
  await expect(field('Abrechnungsart')).toHaveValue('Normal');
  await expect(field('Zuordnungsart')).toHaveValue('Eigenleistung / Material');
  await choose2('Belegart','Rechnung');
  await expect(title).toHaveText('Rechnung prüfen');
  await expect(field('Zuordnungsart')).toHaveValue('');
  await choose2('Belegart','Kassenzettel');
  await expect(field('Finanzierungsquelle')).toBeEnabled();
  await choose2('Firma aus Stammdaten','Baumarkt Test');
  await field('Rechnungsdatum').fill('2026-11-04');await field('Bruttobetrag (€)').fill('50,00');
  await form.getByRole('button',{name:'Kassenzettel buchen',exact:true}).click();await confirm.getByRole('button',{name:'Bestätigen',exact:true}).click();
  await expect(title).toHaveText('Gebuchter Kassenzettel');
  saved=await get('/api/receipts/'+invoice);
  assert.equal(saved.kind,'Kassenzettel');assert.equal(saved.assignment_type,'Eigenleistung');assert.equal(saved.paid_amount,50);
  finance=await get('/api/financing');
  assert.equal(finance.payments.filter(payment=>payment.receipt_id===invoice).length,1);
  assert.equal(finance.equity.find(account=>account.id===equity).balance.available,331);
  assert.deepEqual(errors,[]);
  console.log('PASS combined/persisted document-kind filters, document/receipt icons, mobile layout, alternating dialogs, DIY attribution and exactly one payment per cash receipt.');
 }catch(error){await page.screenshot({path:'/tmp/phb-receipt-kinds-failure.png'});throw error;}
 finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
