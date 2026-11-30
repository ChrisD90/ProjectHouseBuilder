/* Spreadsheet journey: targeted additions, tax conversion, frozen header and no real writes. */
const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 const page=await browser.newPage({locale:'de-DE',viewport:{width:1600,height:1100}});await page.emulateMedia({colorScheme:'light'});
 try{
  const base=process.env.PHB_TEST_URL,errors=[];page.on('pageerror',e=>errors.push(e.message));
  async function post(path,data,headers={}){const r=await page.request.post(base+path,{headers,data});assert(r.ok(),await r.text());return r.json();}
  const owner=(await post('/api/projects',{title:'Planspiele'})).project.id,headers={'X-PHB-Project':String(owner)};
  const tour=await(await page.request.get(base+'/api/project-onboarding',{headers})).json();assert((await page.request.put(base+'/api/project-onboarding',{headers,data:{action:'skip',token:tour.token}})).ok());
  await post('/api/financing/loans',{name:'Bankkredit',principal:1000},headers);await post('/api/financing/equity',{name:'Eigenkapital',opening_balance:500,reserve:100},headers);
  const quote=await post('/api/offers/manual',{vendor:'Dachbetrieb',gross:119,net:100,vat:19,category:'Sonstiges'},headers),oid=quote.id;
  await post('/api/offers/manual',{vendor:'Fensterbetrieb',gross:238,net:200,vat:38,category:'Sonstiges'},headers);
  assert((await page.request.post(base+'/api/offers/'+oid+'/accept',{headers,form:{confirm:'true',mode:'offer'}})).ok());
  const before=(await(await page.request.get(base+'/api/offers',{headers})).json()).offers;
  const gross=title=>page.getByRole('textbox',{name:title+' Planbetrag brutto',exact:true});
  const net=title=>page.getByRole('textbox',{name:title+' Planbetrag netto',exact:true});
  async function addProject(title){
   await page.getByRole('button',{name:'Position hinzufügen',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Position hinzufügen',exact:true});
   await dialog.getByRole('textbox',{name:'Angebot oder Vorhaben',exact:true}).click();await page.getByRole('option',{name:new RegExp('^'+title+' ·')}).click();await dialog.getByRole('button',{name:'Hinzufügen',exact:true}).click();await expect(gross(title)).toBeVisible();
  }
  await page.goto(base+'/p/'+owner+'/szenarien');await page.getByRole('button',{name:'Neues Szenario',exact:true}).click();let dialog=page.getByRole('dialog',{name:'Neues Szenario',exact:true});await dialog.getByRole('textbox').fill('Variante A');await dialog.getByRole('button',{name:'Bestätigen',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Variante A',exact:true})).toBeVisible();await expect(page.getByText('Noch keine Positionen eingeplant',{exact:true})).toBeVisible();await expect(page.locator('.scenario-sheet-body .scenario-sheet-row')).toHaveCount(0);
  await addProject('Dachbetrieb');await expect(gross('Dachbetrieb')).toHaveValue('119,00');await expect(net('Dachbetrieb')).toHaveValue('100,00');
  await expect(page.getByRole('table',{name:'Planpositionen',exact:true}).getByRole('checkbox')).toHaveCount(0);await expect(page.getByRole('textbox',{name:'Planposition',exact:true})).toHaveCount(0);
  assert((await page.locator('.scenario-position-name').first().boundingBox()).width<220);
  await net('Dachbetrieb').fill('200');await expect(gross('Dachbetrieb')).toHaveValue('238,00');await gross('Dachbetrieb').fill('200');await expect(net('Dachbetrieb')).toHaveValue('168,07');
  await page.getByRole('button',{name:'Position hinzufügen',exact:true}).click();dialog=page.getByRole('dialog',{name:'Position hinzufügen',exact:true});await dialog.getByText('Freie Position',{exact:true}).click();await dialog.getByRole('textbox',{name:'Bezeichnung',exact:true}).fill('Innenausbau');await dialog.getByRole('textbox',{name:'Planbetrag brutto (€)',exact:true}).fill('300');await dialog.getByRole('button',{name:'Hinzufügen',exact:true}).click();await expect(net('Innenausbau')).toHaveValue('252,10');
  await expect(page.getByRole('table',{name:'Planpositionen',exact:true})).not.toContainText('Fensterbetrieb');
  await page.getByRole('button',{name:'Dachbetrieb aus Planung entfernen',exact:true}).click();await expect(gross('Dachbetrieb')).toHaveCount(0);await addProject('Dachbetrieb');await expect(gross('Dachbetrieb')).toHaveValue('200,00');
  await gross('Innenausbau').focus();await gross('Innenausbau').press('Enter');await expect(gross('Dachbetrieb')).toBeFocused();
  await page.getByRole('button',{name:'Innenausbau finanzieren',exact:true}).click();dialog=page.getByRole('dialog',{name:'Innenausbau finanzieren',exact:true});await dialog.getByRole('textbox',{name:'Planbetrag aus Bankkredit',exact:true}).fill('100');await dialog.getByRole('button',{name:'Übernehmen',exact:true}).click();
  await page.getByRole('button',{name:'Dachbetrieb finanzieren',exact:true}).click();dialog=page.getByRole('dialog',{name:'Dachbetrieb finanzieren',exact:true});await expect(dialog.getByLabel('Verbleibend auf Bankkredit',{exact:true})).toContainText('900,00');await dialog.getByRole('textbox',{name:'Planbetrag aus Bankkredit',exact:true}).fill('150');await expect(dialog.getByLabel('Verbleibend auf Bankkredit',{exact:true})).toContainText('750,00');await dialog.getByRole('textbox',{name:'Planbetrag aus Eigenkapital',exact:true}).fill('50');await dialog.getByRole('button',{name:'Übernehmen',exact:true}).click();
  await page.getByRole('button',{name:'Position hinzufügen',exact:true}).click();dialog=page.getByRole('dialog',{name:'Position hinzufügen',exact:true});await dialog.getByText('Einnahme',{exact:true}).click();await dialog.getByRole('textbox',{name:'Bezeichnung',exact:true}).fill('Förderung');await dialog.getByRole('textbox',{name:'Geplante Einnahme (€)',exact:true}).fill('100');await dialog.getByRole('button',{name:'Hinzufügen',exact:true}).click();await expect(page.locator('.scenario-income-line')).toContainText('Geplante Einnahme');
  await page.getByRole('button',{name:'Innenausbau finanzieren',exact:true}).click();dialog=page.getByRole('dialog',{name:'Innenausbau finanzieren',exact:true});await expect(dialog.getByLabel('Verbleibend auf Bankkredit',{exact:true})).toContainText('750,00');await dialog.getByRole('textbox',{name:'Planbetrag aus Bankkredit',exact:true}).fill('0');await expect(dialog.getByLabel('Verbleibend auf Bankkredit',{exact:true})).toContainText('850,00');await dialog.getByRole('textbox',{name:'Planbetrag aus Geplante Einnahmen',exact:true}).fill('100');await expect(dialog.getByLabel('Verbleibend auf Geplante Einnahmen',{exact:true})).toContainText('0,00');await dialog.getByRole('button',{name:'Übernehmen',exact:true}).click();
  await page.getByRole('textbox',{name:'Reserve (%)',exact:true}).fill('10');const save=page.getByRole('button',{name:'Speichern',exact:true});await expect(save).toBeEnabled();await save.click();await expect(page.getByText('Ungespeicherte Änderungen',{exact:true})).toBeHidden();await page.reload();await expect(gross('Dachbetrieb')).toHaveValue('200,00');
  const scenarioId=Number(new URL(page.url()).searchParams.get('scenario'));const fixture=(await(await page.request.get(base+'/api/finance-scenarios/'+scenarioId,{headers})).json()).scenario;
  assert.equal(fixture.summary.total,550);assert.equal(fixture.summary.required,450);assert.equal(fixture.summary.income,100);assert.equal(fixture.summary.income_remaining,0);assert.equal(fixture.summary.credit_remaining,850);assert.equal(fixture.summary.equity_remaining,450);
  const payload={revision:fixture.revision,title:fixture.title,notes:fixture.notes,reserve:fixture.data.reserve,lines:fixture.data.lines.map(({paid,source,...line})=>line)};
  for(let index=0;index<35;index++)payload.lines.push({id:require('node:crypto').randomUUID(),title:'Zusatzposition '+index,amount:0,tax_rate:0,enabled:true,allocations:{}});
  const response=await page.request.put(base+'/api/finance-scenarios/'+scenarioId,{headers,data:payload});assert(response.ok(),await response.text());await page.reload();
  const viewport=page.locator('.scenario-table-scroll'),head=page.locator('.scenario-sheet-head');await expect(viewport.locator('.scenario-sheet-row')).toHaveCount(38);
  async function verifyHeader(){
   const previous=await head.boundingBox();await viewport.evaluate(n=>{n.scrollTop=250;});await expect.poll(()=>viewport.evaluate(n=>n.scrollTop>0)).toBe(true);
   assert.notEqual(await head.evaluate(n=>getComputedStyle(n).backgroundColor),'rgba(0, 0, 0, 0)','Header background must be opaque in the current theme');
   const current=await head.boundingBox(),body=await viewport.boundingBox();assert(Math.abs(previous.y-current.y)<1);assert(current.y+current.height<=body.y+1,'Header must stay above the scrolling rows');
   const h=await head.locator('[role=columnheader]').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().left)),cells=await viewport.locator('.scenario-sheet-row').first().locator('[role=cell]').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().left));assert(h.every((x,i)=>Math.abs(x-cells[i])<1),'Column boundaries must stay aligned');
   await viewport.evaluate(n=>{n.scrollTop=0;});
  }
  await verifyHeader();await page.emulateMedia({colorScheme:'dark'});await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme','dark');await verifyHeader();await page.screenshot({path:'/tmp/phb-scenario-sheet-dark.png'});
  await page.getByRole('button',{name:'Duplizieren',exact:true}).click();dialog=page.getByRole('dialog',{name:'Szenario duplizieren',exact:true});await dialog.getByRole('textbox').fill('Variante B');await dialog.getByRole('button',{name:'Bestätigen',exact:true}).click();await expect(page.getByRole('heading',{name:'Variante B',exact:true})).toBeVisible();await gross('Dachbetrieb').fill('250');
  await page.getByRole('button',{name:'Szenarien',exact:true}).click();dialog=page.getByRole('dialog',{name:'Bitte bestätigen',exact:true});await dialog.getByRole('button',{name:'Abbrechen',exact:true}).click();await expect(gross('Dachbetrieb')).toHaveValue('250,00');await expect(save).toBeEnabled();await save.click();await expect(page.getByText('Ungespeicherte Änderungen',{exact:true})).toBeHidden();
  await page.getByRole('button',{name:'Szenarien',exact:true}).click();await page.getByRole('checkbox',{name:'Variante A vergleichen',exact:true}).check();await page.getByRole('checkbox',{name:'Variante B vergleichen',exact:true}).check();await page.getByRole('button',{name:'Varianten vergleichen',exact:true}).click();dialog=page.getByRole('dialog',{name:'Szenarien vergleichen',exact:true});await expect(dialog).toContainText('Innenausbau');await expect(dialog).toContainText('605,00');await expect(dialog).not.toContainText('Fensterbetrieb');
  const after=(await(await page.request.get(base+'/api/offers',{headers})).json()).offers;assert.deepEqual(after,before);assert.deepEqual(errors,[]);
  console.log('PASS targeted additions/removal, read-only names, linked net/gross, cell navigation, aligned fixed header in both themes, save/copy/compare and unchanged real offers.');
 }catch(e){await page.screenshot({path:'/tmp/phb-finance-scenarios-debug.png'});throw e;}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
