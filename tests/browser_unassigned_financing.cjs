const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const { skipProjectTour } = require("./browser_helpers.cjs");
const assert=require('node:assert/strict');
const base=process.env.PHB_TEST_URL;
if(!base)throw Error('Use dev/ui_browser_smoke.py.');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  const owner=(await(await page.request.post(base+'/api/projects',{data:{title:'Offene Finanzierungszuordnung'}})).json()).project.id;await skipProjectTour(page.request,base,owner);
  const headers={'X-PHB-Project':String(owner)};
  async function post(path,data){const r=await page.request.post(base+path,{headers,data});assert(r.ok(),await r.text());return r.json();}
  const equity=(await post('/api/financing/equity',{name:'Baukonto',opening_balance:500,reserve:0})).id;
  async function receipt(number,gross,paid=0){
   const upload=await page.request.post(base+'/api/receipts',{headers,multipart:{analysis_mode:'local',file:{name:number+'.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n'+number)}}});
   assert.equal(upload.status(),201,await upload.text());const id=(await upload.json()).id;
   const r=await page.request.patch(base+'/api/receipts/'+id,{headers,data:{supplier:'Testlieferant',invoice_number:number,document_date:'2026-11-03',gross_amount:gross,paid_amount:paid,assignment_type:'Eigenleistung',book_now:true}});
   assert(r.ok(),await r.text());return id;
  }
  const first=await receipt('Teilweise',100),legacy=await receipt('Bisherige Zahlung',60,60),assigned=await receipt('Zugeordnet',40);
  await receipt('Noch unbezahlt',20);
  const pay=(id,source,amount)=>post('/api/financing/payments',{receipt_id:id,source,amount,payment_date:'2026-11-03',...(source==='equity'?{equity_id:equity}:{})});
  await pay(first,'equity',30);const pending=await pay(first,'unassigned',20);await pay(assigned,'equity',40);
  await page.goto(base+'/p/'+owner+'/finanzierung');
  const check=page.getByRole('button',{name:/^Belege prüfen/});
  // Assigning financing opens the receipt subpage on its payment panel.
  const panel=page.getByRole('region',{name:'Zahlung',exact:true}),form=panel.getByRole('form',{name:'Zahlung buchen'});
  const history=panel.getByLabel('Erfasste Zahlungen',{exact:true}),confirm=page.getByRole('dialog',{name:'Bitte bestätigen'});
  const back=page.getByRole('button',{name:'Zurück zu Belegen',exact:true});
  await expect(check).toContainText('Belege prüfen (2)');
  await check.click();
  let overview=page.getByRole('dialog',{name:'Belege ohne Finanzierungszuordnung',exact:true});
  await expect(overview.locator('tbody tr')).toHaveCount(2);
  const row=overview.locator('tbody tr').filter({hasText:'Teilweise'});
  await expect(row.locator('td').nth(5)).toContainText('20,00');
  await expect(overview.getByText('80,00 €',{exact:true})).toBeVisible();
  await row.getByRole('link',{name:'Finanzierung zuordnen',exact:true}).click();
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('group',{name:'Zahlungsstand'})).toContainText('Finanzierung noch offen: 20,00');
  await history.locator('.phb-list-row').filter({hasText:'Nicht zugewiesen'}).getByRole('button',{name:'Finanzierung zuordnen'}).click();
  assert.ok(pending.id);
  await expect(form.getByRole('textbox',{name:'Konto / Kredit'})).toHaveValue(/^Baukonto/);
  await form.getByRole('button',{name:'Zuordnung speichern',exact:true}).click();
  await confirm.getByRole('button',{name:'Bestätigen',exact:true}).click();
  await expect(page.getByRole('status').filter({hasText:'Zuordnung gespeichert.'})).toBeVisible();
  await expect(form.getByRole('button',{name:'Zahlung buchen',exact:true})).toBeVisible();
  let state=await(await page.request.get(base+'/api/financing',{headers})).json();
  assert.equal(state.receipts.find(r=>r.id===first).paid,50);
  assert.equal(state.payments.filter(p=>p.receipt_id===first).length,2);
  assert.equal(state.summary.unassigned_paid_receipts,60);
  await back.click();
  await expect(page).toHaveURL(base+'/p/'+owner+'/belege');
  await page.getByRole('link',{name:'Kredite & Eigenkapital',exact:true}).click();
  await expect(check).toContainText('Belege prüfen (1)');
  await check.click();
  overview=page.getByRole('dialog',{name:'Belege ohne Finanzierungszuordnung',exact:true});
  await expect(overview.locator('tbody tr')).toHaveCount(1);
  await overview.getByRole('link',{name:'Finanzierung zuordnen',exact:true}).click();
  await expect(panel).toBeVisible();
  await history.locator('.phb-list-row').filter({hasText:'bisherige Zahlung'}).getByRole('button',{name:'Finanzierung zuordnen'}).click();
  await form.getByRole('button',{name:'Zuordnung speichern',exact:true}).click();
  await confirm.getByRole('button',{name:'Bestätigen',exact:true}).click();
  await expect(page.getByRole('status').filter({hasText:'Zuordnung gespeichert.'})).toBeVisible();
  // Fully paid and assigned: nothing left to submit for this receipt.
  await expect(form).toHaveCount(0);
  await back.click();
  await page.getByRole('link',{name:'Kredite & Eigenkapital',exact:true}).click();
  await expect(page.getByLabel('Eigenkapital Baukonto',{exact:true})).toBeVisible();
  await expect(check).toHaveCount(0);
  state=await(await page.request.get(base+'/api/financing',{headers})).json();
  assert.equal(state.summary.unassigned_paid_receipts,0);
  assert.equal(state.receipts.find(r=>r.id===legacy).paid,60);
  assert.equal(state.equity.find(r=>r.id===equity).balance.available,350);
  assert.deepEqual(errors,[]);
  console.log('PASS actionable finance warning, partial and legacy payments, direct assignment workflow, no double payment, refreshed warning and clean close URL.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
