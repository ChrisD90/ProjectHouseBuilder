const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const { skipProjectTour } = require("./browser_helpers.cjs");
const assert=require('node:assert/strict');
const base=process.env.PHB_TEST_URL;
function pdf(){
 const content='BT /F1 12 Tf 50 780 Td (Testfirma GmbH) Tj 0 -20 Td (Angebot Nr TEST-1) Tj 0 -20 Td (Gesamtbetrag 1190,00 EUR) Tj ET';
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+content.length+' >>\nstream\n'+content+'\nendstream'];
 let result='%PDF-1.4\n';const offsets=[];for(const [i,object] of objects.entries()){offsets.push(result.length);result+=(i+1)+' 0 obj\n'+object+'\nendobj\n';}const start=result.length;
 return Buffer.from(result+'xref\n0 6\n0000000000 65535 f \n'+offsets.map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF');
}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];page.on('pageerror',error=>errors.push(error.message));
 try{
  const owner=(await(await page.request.post(base+'/api/projects',{data:{title:'Angebote prüfen und planen'}})).json()).project.id,headers={'X-PHB-Project':String(owner)};
  await skipProjectTour(page.request,base,owner);
  async function api(method,path,data){const r=await page.request[method](base+path,{headers,data});assert(r.ok(),await r.text());return r.json();}
  const company=(await api('post','/api/contractors',{name:'Testfirma GmbH',trade:'Elektro'})).contractor.id;
  const upload=await page.request.post(base+'/api/offers/import',{headers,multipart:{analysis_mode:'local',file:{name:'Angebot.pdf',mimeType:'application/pdf',buffer:pdf()}}});assert(upload.ok(),await upload.text());const id=(await upload.json()).id;
  await api('patch','/api/offers/'+id+'/draft',{vendor:'Testfirma GmbH',contractor_id:company,net:1000,gross:1190,vat:190,category:'Elektro',positions:[{number:'1',description:'Kabel liefern',section:'Elektro',net_amount:500},{number:'2',description:'Dosen setzen',section:'Elektro',net_amount:500}]});
  const offer=async()=>(await api('get','/api/offers')).offers.find(row=>row.id===id);
  await page.goto(base+'/p/'+owner+'/angebote?offer_draft='+id);
  const workflow=page.getByRole('dialog',{name:'Angebot erfassen und prüfen'}),draft=workflow.locator('[data-review-card="'+id+'"]');
  await expect(draft).toBeVisible();await expect(workflow.getByRole('tab',{name:'Prüfen (1)'})).toHaveAttribute('aria-selected','true');
  await draft.locator('input[name$="description"]').first().fill('Kabel liefern (geprüft)');
  await draft.getByRole('checkbox',{name:'Als mögliche Eigenleistung planen'}).first().check();await expect(draft).toContainText('595,00');
  await page.evaluate(()=>document.documentElement.setAttribute('data-mantine-color-scheme','dark'));
  await workflow.screenshot({path:'/tmp/phb-offer-positions-dark.png'});
  await draft.getByRole('button',{name:'Geprüft – in Liste übernehmen'}).click();
  await expect(workflow).toBeHidden();await expect(page).toHaveURL(base+'/p/'+owner+'/angebote');
  assert.equal((await offer()).status,'Angebot');assert.equal((await offer()).positions[0].own_work,true);assert.equal((await offer()).positions[0].description,'Kabel liefern (geprüft)');
  // Own-work scenarios are edited per position in the native positions dialog.
  const detail=base+'/p/'+owner+'/angebote/'+id;
  await page.getByRole('link',{name:'Details zu Testfirma GmbH öffnen'}).click();await expect(page).toHaveURL(detail);
  const positions=page.getByRole('dialog',{name:'Positionen · Testfirma GmbH'});
  async function toggleOwnWork(number){
   await positions.getByRole('button',{name:'Position '+number,exact:true}).click();
   await positions.locator('[data-position-key]').filter({hasText:'Pos. '+number+' ·'}).getByRole('checkbox',{name:'Als mögliche Eigenleistung planen'}).click();
  }
  await page.getByRole('button',{name:'Positionen',exact:true}).click();await expect(positions).toBeVisible();
  await expect(positions).toContainText('595,00');
  await toggleOwnWork(2);await toggleOwnWork(1);
  await positions.getByRole('button',{name:'Speichern',exact:true}).click();await expect(positions).toBeHidden();
  await expect.poll(async()=>(await offer()).positions.map(position=>position.own_work)).toEqual([false,true]);
  // Accepted orders keep their agreed value when the scenario changes.
  await api('patch','/api/offers/'+id,{status:'Angenommen'});await page.reload();
  await page.getByRole('button',{name:'Positionen',exact:true}).click();await expect(positions).toBeVisible();
  await toggleOwnWork(1);
  await positions.getByRole('button',{name:'Speichern',exact:true}).click();await expect(positions).toBeHidden();
  await expect.poll(async()=>(await offer()).diy_estimate.remaining_gross).toBe(0);
  assert.equal((await offer()).agreed_gross,1190);assert.equal((await api('get','/api/costs')).items.find(row=>row.offer_id===id).committed,1190);
  assert.deepEqual(errors,[]);console.log('PASS draft save/promote without false conflicts, persisted DIY scenarios on the native page and unchanged accepted order totals.');
 }catch(error){await page.screenshot({path:'/tmp/phb-offer-extensions-failure.png'});throw error;}
 finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
