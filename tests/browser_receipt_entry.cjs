/* Isolated regression for receipt entry, field help and import handoff. */
const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const { skipProjectTour } = require("./browser_helpers.cjs");
const assert=require('node:assert/strict');
const base=process.env.PHB_TEST_URL;
if(!base)throw Error('Use dev/ui_browser_smoke.py.');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 const page=await browser.newPage({locale:'de-DE',viewport:{width:1440,height:1000}}),errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 try{
  const owner=(await(await page.request.post(base+'/api/projects',{data:{title:'Belege erfassen'}})).json()).project.id;await skipProjectTour(page.request,base,owner);
  const headers={'X-PHB-Project':String(owner)};
  const receipts=async()=>(await(await page.request.get(base+'/api/receipts',{headers})).json()).receipts;
  await page.goto(base+'/p/'+owner+'/belege');
  // New receipts are uploaded in the overview's native dialog.
  await page.getByRole('button',{name:'Kassenzettel erfassen',exact:true}).click();
  let dialog=page.getByRole('dialog',{name:'Kassenzettel hochladen'});
  const choose=async(scope,name,option)=>{await scope.getByRole('textbox',{name,exact:true}).click();await page.getByRole('option',{name:option,exact:true}).click();};
  await expect(dialog.getByRole('form',{name:'Belege erfassen'})).toBeVisible();
  // Hints sit below their fields; the submit button closes the dialog's right edge.
  const box=async locator=>locator.boundingBox();
  const files=await box(dialog.locator('.mantine-FileInput-input')),submit=await box(dialog.getByRole('button',{name:'Dateien analysieren',exact:true}));
  const hint=await box(dialog.getByText(/^PDF, JPG, PNG oder WEBP/));
  assert(hint.y>=files.y+files.height-1,'Dateihinweis steht unter dem Feld');
  const formBox=await box(dialog.getByRole('form',{name:'Belege erfassen'}));
  assert(Math.abs(submit.x+submit.width-formBox.x-formBox.width)<2,'Absenden rechtsbündig');
  await choose(dialog,'Verarbeitung','Ohne Analyse als Entwurf speichern');
  await expect(dialog.getByRole('textbox',{name:'Analyseart',exact:true})).toBeDisabled();
  await dialog.locator('input[type=file]').setInputFiles({name:'Bon-ohne-Analyse.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\nNur ablegen')});
  await dialog.getByRole('button',{name:'Als Entwurf speichern',exact:true}).click();
  await expect(dialog).toBeHidden();
  await expect.poll(async()=>(await receipts()).length).toBe(1);
  const draft=(await receipts())[0];
  const detail=await(await page.request.get(base+'/api/receipts/'+draft.id,{headers})).json();
  assert.equal(detail.source,'Ohne Analyse');assert.equal(detail.kind,'Kassenzettel');
  assert.equal(detail.status,'Entwurf');assert.equal(detail.paid_amount,0);assert.equal(detail.gross_amount,null);

  // Keep the browser waiting while the real server retains exactly one job/file.
  let delay=true,submissions=0;
  let releaseStatus;
  const heldStatus=new Promise(resolve=>{releaseStatus=resolve;});
  let finishStatus;
  const statusFinished=new Promise(resolve=>{finishStatus=resolve;});
  page.on('request',r=>{if(new URL(r.url()).pathname==='/api/import-jobs'&&r.method()==='POST')submissions++;});
  await page.route('**/api/import-jobs/batches/*',async route=>{
   const response=await route.fetch(),body=await response.json();
   if(delay)await heldStatus;
   if(delay)for(const job of body.jobs){job.status='Läuft';job.stage='Analyse läuft im Test';}
   await route.fulfill({response,json:body});
   finishStatus();
  });
  await page.getByRole('button',{name:'Rechnung erfassen',exact:true}).click();
  dialog=page.getByRole('dialog',{name:'Rechnung hochladen und prüfen'});
  await dialog.locator('input[type=file]').setInputFiles({name:'Rechnung-Hintergrund.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\nHintergrundwechsel')});
  const statusRequested=page.waitForRequest(request=>request.url().includes('/api/import-jobs/batches/'));
  await dialog.getByRole('button',{name:'Dateien analysieren',exact:true}).click();
  await statusRequested;
  const background=page.getByRole('button',{name:'Im Hintergrund fortsetzen',exact:true});
  await expect(background).toBeEnabled();await background.click();
  await expect(background).not.toBeVisible();
  await expect(dialog).toBeHidden();
  delay=false;releaseStatus();await statusFinished;await page.unroute('**/api/import-jobs/batches/*');
  await expect.poll(async()=>(await receipts()).length).toBe(2);
  assert.equal(submissions,1,'Handoff must not upload or start the document twice');
  await expect(page.getByRole('button',{name:'Warteschlange',exact:true})).toBeEnabled();
  await page.reload();
  // Existing receipts open as their own subpage.
  await page.locator('.receipt-native-card').filter({hasText:'Bon-ohne-Analyse.pdf'}).click();
  await expect(page).toHaveURL(new RegExp('/belege/'+draft.id+'$'));
  const form=page.getByRole('form',{name:'Beleg bearbeiten'});
  // Chromium's PDF viewer takes focus once the preview loaded; keys sent before would go there.
  const settled=async()=>{await expect(form).toBeVisible();await page.waitForFunction(()=>document.activeElement?.tagName==='IFRAME',null,{timeout:5000}).catch(()=>{});};
  await settled();
  await expect(form.locator('section[aria-label]')).toHaveCount(2);
  assert.deepEqual(await form.locator('section[aria-label]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label'))),['Zuordnung','Rechnungsdaten']);
  const order=[];
  for(const name of ['Zuordnungsart','Belegart','Rechnungs- / Bonnummer','Bruttobetrag (€)'])order.push((await box(form.getByRole('textbox',{name,exact:true}))).y);
  assert(order.every((y,i)=>i===0||y>=order[i-1]),'Attribution, kind, dates and amounts follow the intended order');
  const help=async section=>{await form.getByRole('button',{name:'Hinweise zu '+section,exact:true}).click();return page.getByRole('dialog').filter({hasText:section==='Zuordnung'?'angenommenes Angebot':'Kassenzettel werden beim Buchen'});};
  let bubble=await help('Zuordnung');
  await expect(bubble).toBeVisible();
  await page.screenshot({path:'/tmp/phb-receipt-entry.png'});
  await form.getByRole('heading',{name:'Rechnungsdaten'}).click();await expect(bubble).toBeHidden();
  // The color scheme switch moved to the system settings; set the stored scheme directly.
  await page.evaluate(()=>localStorage.setItem('mantine-color-scheme-value','dark'));await page.reload();
  await settled();
  bubble=await help('Rechnungsdaten');
  await expect(bubble).toBeVisible();
  await page.screenshot({path:'/tmp/phb-receipt-entry-dark.png'});
  await page.setViewportSize({width:390,height:844});
  await expect.poll(()=>bubble.evaluate(node=>{
   const rect=node.getBoundingClientRect();return rect.x>=0&&rect.right<=innerWidth+1;
  })).toBe(true);
  // Layout settles a frame after the resize.
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await page.screenshot({path:'/tmp/phb-receipt-entry-mobile.png'});
  // The retained classic UI offers the same foreground handoff.
  await page.setViewportSize({width:1440,height:1000});
  await page.goto(base+'/belege?_classic=1&project_id='+owner);
  await page.locator('#phbImportToast').getByRole('button',{name:'Schließen',exact:true}).click();
  await page.locator('#openReceiptWorkflow').click();
  delay=true;
  await page.route('**/api/import-jobs/batches/*',async route=>{
   const response=await route.fetch(),body=await response.json();
   if(delay)for(const job of body.jobs){job.status='Läuft';job.stage='Klassische Analyse';}
   await route.fulfill({response,json:body});
  });
  await page.locator('#upload input[type=file]').setInputFiles({name:'Klassischer-Upload.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\nKlassischer Wechsel')});
  await page.locator('#receiptUploadButton').click();
  await expect(page.locator('#phbImportBackground')).toBeEnabled();
  await page.locator('#phbImportBackground').click();
  await expect(page.locator('#phbImportWait')).not.toBeVisible();
  await expect(page.locator('#receiptWorkflowDialog')).not.toBeVisible();
  delay=false;await page.unroute('**/api/import-jobs/batches/*');
  await expect.poll(async()=>(await receipts()).length).toBe(3);
  assert.deepEqual(errors,[]);
  console.log('PASS compact upload, contextual help in light/dark/mobile, ordered fields, no-analysis drafts and React/classic background handoff without duplicate imports.');
 }catch(error){await page.screenshot({path:'/tmp/phb-receipt-entry-failure.png'});throw error;}
 finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
