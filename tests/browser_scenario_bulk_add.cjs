/* Batch selection preserves every existing scenario field and never books real data. */
const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});const page=await browser.newPage({locale:'de-DE',viewport:{width:1500,height:1000}});
 try{
  const base=process.env.PHB_TEST_URL,owner=(await(await page.request.post(base+'/api/projects',{data:{title:'Mehrfachübernahme'}})).json()).project.id,headers={'X-PHB-Project':String(owner)},errors=[];page.on('pageerror',e=>errors.push(e.message));
  async function api(method,path,data){const r=await page.request[method](base+path,{data,headers});assert(r.ok(),await r.text());return r.json();}
  const tour=await api('get','/api/project-onboarding');await api('put','/api/project-onboarding',{action:'skip',token:tour.token});
  const equity=(await api('post','/api/financing/equity',{name:'Planungskonto',opening_balance:10000})).id;
  await api('post','/api/offers/manual',{vendor:'Dachbetrieb',gross:119,net:100,vat:19,category:'Sonstiges'});await api('post','/api/offers/manual',{vendor:'Fensterbetrieb',gross:238,net:200,vat:38,category:'Sonstiges'});
  await api('post','/api/self-work',{title:'Gartenprojekt',materials:[{title:'Holz',quantity:1,unit:'Stück',unit_price:50}]});
  const before=await api('get','/api/offers'),beforeWork=await api('get','/api/self-work'),beforeFinance=await api('get','/api/financing');
  await page.goto(base+'/p/'+owner+'/szenarien');await page.getByRole('button',{name:'Neues Szenario',exact:true}).click();let dialog=page.getByRole('dialog',{name:'Neues Szenario',exact:true});await dialog.getByRole('textbox').fill('Sammelplanung');await dialog.getByRole('button',{name:'Bestätigen',exact:true}).click();await expect(page.getByRole('heading',{name:'Sammelplanung',exact:true})).toBeVisible();
  const sid=new URL(page.url()).searchParams.get('scenario'),fixture=(await api('get','/api/finance-scenarios/'+sid)).scenario;
  const lines=fixture.data.lines.map(({paid,source,...line})=>line);const first=lines.find(line=>line.title==='Dachbetrieb');first.amount=501;first.tax_rate=7;first.allocations={['equity:'+equity]:200};
  await api('put','/api/finance-scenarios/'+sid,{revision:fixture.revision,title:fixture.title,notes:fixture.notes,reserve:fixture.data.reserve,lines});await page.reload();
  await page.getByRole('button',{name:'Position hinzufügen',exact:true}).click();dialog=page.getByRole('dialog',{name:'Position hinzufügen',exact:true});
  await dialog.getByRole('textbox',{name:'Angebote und Vorhaben',exact:true}).click();
  await page.getByRole('option',{name:/^Dachbetrieb ·/}).click();await page.getByRole('option',{name:/^Fensterbetrieb ·/}).click();await page.getByRole('option',{name:/^Gartenprojekt ·/}).click();
  await expect(dialog.getByText(/3 ausgewählt/)).toBeVisible();await page.screenshot({path:'/tmp/phb-scenario-bulk-add.png'});
  await dialog.getByRole('button',{name:'3 Positionen hinzufügen',exact:true}).click();await expect(dialog).toBeHidden();await expect(page.locator('.scenario-sheet-body .scenario-sheet-row')).toHaveCount(3);
  await expect(page.getByRole('textbox',{name:'Dachbetrieb Planbetrag brutto',exact:true})).toHaveValue('501,00');
  await page.getByRole('button',{name:'Speichern',exact:true}).click();await expect(page.getByText('Ungespeicherte Änderungen',{exact:true})).toBeHidden();
  const saved=(await api('get','/api/finance-scenarios/'+sid)).scenario;assert.equal(saved.data.lines.filter(x=>x.enabled).length,3);const roof=saved.data.lines.find(x=>x.title==='Dachbetrieb');assert.equal(roof.amount,501);assert.equal(roof.tax_rate,7);assert.equal(roof.allocations['equity:'+equity],200);
  assert.deepEqual(await api('get','/api/offers'),before);assert.deepEqual(await api('get','/api/self-work'),beforeWork);assert.deepEqual(await api('get','/api/financing'),beforeFinance);assert.deepEqual(errors,[]);
  console.log('PASS multiple offers and self-work in one addition; scenario amount, VAT and allocations preserved; real project data unchanged.');
 }catch(error){await page.screenshot({path:'/tmp/phb-scenario-bulk-debug.png'});throw error;}finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
