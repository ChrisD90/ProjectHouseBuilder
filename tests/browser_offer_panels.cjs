const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const { skipProjectTour, useFullScale } = require("./browser_helpers.cjs");
const assert=require('node:assert/strict');
const base=process.env.PHB_TEST_URL;
if(!base)throw Error('Use dev/ui_browser_smoke.py.');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await useFullScale(page);
  let connected=false,requests=0;
  await page.route('**/api/ai/status*',route=>route.fulfill({json:{connected,sharing:connected,credits_acknowledged:connected}}));
  await page.route('**/api/ai/models*',route=>route.fulfill({json:{models:[{slug:'test',name:'Testmodell'}]}}));
  await page.route('**/api/ai/offers/compare*',route=>{requests++;return route.fulfill({json:{analysis:'Vergleich erfolgreich'}});});
  const owner=(await(await page.request.post(base+'/api/projects',{data:{title:'Angebotspanels'}})).json()).project.id;
  await skipProjectTour(page.request,base,owner);
  const headers={'X-PHB-Project':String(owner)};
  for(const vendor of ['Firma A','Firma B']){
   const response=await page.request.post(base+'/api/offers/manual',{headers,data:{vendor,gross:100,category:'Elektro'}});
   assert(response.ok(),await response.text());
  }
  const acceptedResponse=await page.request.post(base+'/api/offers/manual',{headers,data:{vendor:'Fachbetrieb für energetische Gebäudesanierung und moderne Haustechnik GmbH',gross:25000,category:'Elektro'}});
  assert(acceptedResponse.ok(),await acceptedResponse.text());const accepted=(await acceptedResponse.json()).id;
  const acceptance=await page.request.patch(base+'/api/offers/'+accepted,{headers,data:{status:'Angenommen'}});assert(acceptance.ok(),await acceptance.text());
  const costs=(await(await page.request.get(base+'/api/costs',{headers})).json()).items;
  const cost=costs.find(item=>item.offer_id===accepted).id;
  for(const number of ['R-100','Rechnung-mit-einem-sehr-langen-Bezeichner-und-vielen-Details-200']){
   const upload=await page.request.post(base+'/api/receipts',{headers,multipart:{analysis_mode:'none',file:{name:number+'.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n'+number)}}});
   assert(upload.ok(),await upload.text());const rid=(await upload.json()).id;
   const saved=await page.request.patch(base+'/api/receipts/'+rid,{headers,data:{invoice_number:number,supplier:'Fachbetrieb',document_date:'2026-11-04',gross_amount:100,cost_item_id:cost}});
   assert(saved.ok(),await saved.text());
  }
  // Three full rows of five tiles fit, so 16 tiles make the list scroll on every width.
  for(let i=0;i<13;i++){
   const response=await page.request.post(base+'/api/offers/manual',{headers,data:{vendor:'Weiterer Betrieb '+i,gross:100,category:'Elektro'}});assert(response.ok(),await response.text());
  }
  await page.goto(base+'/p/'+owner+'/angebote');
  await expect(page.getByRole('heading',{name:'Angebote',exact:true})).toBeVisible();
  await expect(page.locator('.page-header')).toContainText('Erst wenn du');
  await expect(page.locator('iframe[title="Angebote"]')).toHaveCount(0);
  const list=page.locator('section[aria-label="Angebote"] .offer-native-list');
  await expect(list.locator('[data-offer-card]')).toHaveCount(16);
  for(const theme of ['light','dark']){
   await page.evaluate(theme=>document.documentElement.setAttribute('data-mantine-color-scheme',theme),theme);
   for(const width of [1600,1280,1040,820,390]){
    await page.setViewportSize({width,height:1000});
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    if(width===1600)await expect.poll(()=>list.evaluate(node=>getComputedStyle(node).gridTemplateColumns.split(' ').length)).toBe(5);
    const tile=list.locator('[data-offer-card="'+accepted+'"]');
    const layout=await tile.evaluate(node=>{
     const rect=node.getBoundingClientRect(),open=node.querySelector('.offer-native-open'),vendor=open.firstElementChild.getBoundingClientRect(),header=node.firstElementChild.getBoundingClientRect(),actions=node.lastElementChild.getBoundingClientRect(),price=open.children[2].getBoundingClientRect();
     const list=node.parentElement;
     return {height:rect.height,headerBottom:header.bottom,vendorTop:vendor.top,vendorHeight:vendor.height,priceBottom:price.bottom,actionsTop:actions.top,actionsBottom:actions.bottom,bottom:rect.bottom,scrolls:list.scrollHeight>list.clientHeight,overflow:document.documentElement.scrollWidth>innerWidth};
    });
    assert(layout.height<=212,'Kachel soll deutlich kompakter als 280px sein.');
    assert(layout.vendorTop>=layout.headerBottom&&layout.vendorHeight<=40,'Langer Firmenname darf die Kopfaktionen nicht überdecken.');
    assert(layout.actionsBottom<=layout.bottom+1,'Aktionen dürfen nicht abgeschnitten werden.');
    assert(layout.priceBottom<=layout.actionsTop,'Preis darf die Aktionen nicht überdecken.');
    assert(layout.scrolls,'Bei 16 Kacheln soll die Liste scrollen.');assert(!layout.overflow,'Kein horizontaler Seitenüberlauf.');
    await tile.getByRole('button',{name:'Zugeordnete Rechnungen anzeigen: 2'}).click();
    const dialog=page.getByRole('dialog',{name:/^Rechnungen · Fachbetrieb/});await expect(dialog).toBeVisible();
    await expect(dialog.locator('tbody tr')).toHaveCount(2);
    const aligned=await dialog.locator('tbody tr').evaluateAll(rows=>rows.every(row=>{
     const cell=row.lastElementChild,buttons=[...cell.querySelectorAll('a')].map(link=>link.getBoundingClientRect());
     const title=row.querySelector('td p').getBoundingClientRect(),status=row.children[1].getBoundingClientRect();
     return title.right<=status.left+1&&getComputedStyle(cell).display==='table-cell'&&Math.abs(buttons[0].top-buttons[1].top)<1&&Math.abs(buttons[0].height-buttons[1].height)<1&&buttons[0].right<=buttons[1].left;
    }));assert(aligned,'Rechnungsaktionen sollen nebeneinander und gleich hoch ausgerichtet sein.');
    if(width===1280)await dialog.screenshot({path:'/tmp/phb-offer-invoices-'+theme+'.png'});
    await dialog.getByRole('button',{name:'Schließen'}).click();await expect(dialog).toBeHidden();
   }
   await page.setViewportSize({width:1600,height:1000});
   await list.screenshot({path:'/tmp/phb-offer-tiles-'+theme+'.png'});
  }
  const control=page.getByRole('button',{name:'Angebote mit ChatGPT vergleichen'});
  await expect(control).toHaveAttribute('aria-expanded','false');
  await control.click();await expect(control).toHaveAttribute('aria-expanded','true');
  const hint=page.getByText('Zum Vergleichen bitte ChatGPT über den Verbindungsbutton im Header verbinden.');
  await expect(hint).toBeVisible();
  const choices=page.getByRole('group',{name:'Angebote zum KI-Vergleich auswählen'}).getByRole('checkbox');
  await choices.nth(0).check();await choices.nth(1).check();
  await expect(page.getByText('2 ausgewählt · 2 bis 8 erforderlich')).toBeVisible();
  const run=page.getByRole('button',{name:'Ausgewählte Angebote mit KI vergleichen'});
  await expect(run).toBeDisabled();assert.equal(requests,0);
  await control.focus();await control.press('Enter');await expect(control).toHaveAttribute('aria-expanded','false');
  await control.press('Enter');await expect(control).toHaveAttribute('aria-expanded','true');
  connected=true;await page.evaluate(()=>window.PHBReactBridge.ai.refresh());
  await expect(hint).toBeHidden();
  await expect(run).toBeEnabled();
  await run.click();
  await expect(page.locator('.phb-ai-report')).toHaveText('Vergleich erfolgreich');assert.equal(requests,1);
  await expect(page.getByText('KI-Vorschlag – Angaben anhand der Originalangebote prüfen.')).toBeVisible();
  connected=false;await page.evaluate(()=>window.PHBReactBridge.ai.refresh());
  await expect(run).toBeDisabled();
  await expect(hint).toBeVisible();
  const rejected=page.getByRole('button',{name:/Abgelehnte Angebote/});
  await rejected.click();await expect(rejected).toHaveAttribute('aria-expanded','true');
  await expect(page.getByText('Keine abgelehnten Angebote.')).toBeVisible();
  await page.setViewportSize({width:390,height:844});
  await expect(control).toBeVisible();
  const fits=await control.evaluate(node=>node.getBoundingClientRect().right<=innerWidth+1);assert(fits);
  assert.deepEqual(errors,[]);
  console.log('PASS native offer list: five-column tiles, responsive scrolling, long vendor names, aligned invoice actions in light/dark and mobile, collapsed comparison and live connection guard.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
