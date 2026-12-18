const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {skipProjectTour, clickInFrame }=require('./browser_helpers.cjs');
const base=process.env.PHB_TEST_URL;
(async()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'phb-inbox-browser-'));
 fs.mkdirSync(path.join(folder,'Unterordner'));
 const write=(name,text)=>{const file=path.join(folder,name);fs.writeFileSync(file,text);const past=new Date(Date.now()-60000);fs.utimesSync(file,past,past);};
 write('Rechnung.pdf','%PDF-1.4\nRechnung Eingang');write('Bon.pdf','%PDF-1.4\nBon Eingang');write('Grundriss.txt','Projektplan im Original');
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  const page=await browser.newPage({locale:'de-DE',viewport:{width:1440,height:1000}}),errors=[];page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));
  const owner=(await(await page.request.post(base+'/api/projects',{data:{title:'Dokumenteneingang prüfen'}})).json()).project.id,headers={'X-PHB-Project':String(owner)};
  await skipProjectTour(page.request,base,owner);
  const trigger=()=>page.getByRole('button',{name:/^Dokumenteneingang(?::|$)/});
  const inbox=page.getByRole('dialog',{name:'Dokumenteneingang',exact:true}),settings=page.getByRole('dialog',{name:'Dokumenteneingang einstellen',exact:true}),classify=page.getByRole('dialog',{name:'Dokument zuordnen',exact:true});
  async function choose(dialog,label,option){await dialog.getByRole('textbox',{name:label,exact:true}).click();await page.getByRole('option',{name:option,exact:true}).click();}
  await page.goto(base+'/p/'+owner+'/kosten');await trigger().click();await inbox.getByRole('button',{name:'Ordner einrichten',exact:true}).click();
  await settings.getByRole('textbox',{name:'Eingangsordner',exact:true}).fill(folder);await settings.getByRole('button',{name:'Speichern',exact:true}).click();await expect(settings).toBeHidden();
  await expect(trigger()).toHaveAccessibleName('Dokumenteneingang: 3');assert.equal((await(await page.request.get(base+'/api/import-jobs',{headers})).json()).jobs.length,0);
  await inbox.getByRole('button',{name:'Dokument zuordnen: Rechnung.pdf',exact:true}).click();await choose(classify,'Dokumenttyp','Rechnung');await choose(classify,'Analyse','Ohne Analyse als Entwurf speichern');await classify.getByRole('button',{name:'Verarbeitung starten',exact:true}).click();
  const frame=page.frameLocator('.frame-slot:not([hidden]) > iframe[title="Belegdetails"]:not([hidden])');await expect(frame.locator('#receiptWorkflowDialog')).toBeVisible({timeout:30000});await clickInFrame(frame.locator('#closeReceiptWorkflow'));await expect(page).toHaveURL(new RegExp('/p/'+owner+'/belege$'));
  await trigger().click();await expect(trigger()).toHaveAccessibleName('Dokumenteneingang: 2');assert(fs.existsSync(path.join(folder,'Rechnung.pdf')));
  await inbox.getByRole('button',{name:'Dokument zuordnen: Bon.pdf',exact:true}).click();await choose(classify,'Dokumenttyp','Kassenzettel');await choose(classify,'Analyse','Ohne Analyse als Entwurf speichern');await choose(classify,'Verarbeitung','Im Hintergrund – später prüfen');await classify.getByRole('button',{name:'Verarbeitung starten',exact:true}).click();await expect(classify).toBeHidden();await expect(inbox).toBeHidden();
  await expect.poll(async()=>{const rows=(await(await page.request.get(base+'/api/receipts',{headers})).json()).receipts;return rows.some(row=>(row.filename==='Bon.pdf'||row.original_name==='Bon.pdf')&&row.kind==='Kassenzettel');},{timeout:30000}).toBe(true);
  await trigger().click();await inbox.getByRole('button',{name:'Dokument zuordnen: Grundriss.txt',exact:true}).click();await choose(classify,'Dokumenttyp','Projektunterlage');await classify.getByRole('button',{name:'Verarbeitung starten',exact:true}).click();
  const doc=page.getByRole('dialog',{name:'Dokument pflegen',exact:true});await expect(doc).toBeVisible({timeout:30000});await doc.getByRole('button',{name:'Schließen',exact:true}).click();
  write('Neu.txt','Neue Unterlage');await trigger().click();await inbox.getByRole('button',{name:'Jetzt prüfen',exact:true}).click();await expect(trigger()).toHaveAccessibleName('Dokumenteneingang: 1');
  await inbox.getByRole('button',{name:'Aus Eingang ausblenden: Neu.txt',exact:true}).click();await expect(trigger()).toHaveAccessibleName('Dokumenteneingang');await inbox.getByRole('checkbox',{name:'Ausgeblendete anzeigen',exact:true}).check();await inbox.getByRole('button',{name:'Wieder anzeigen: Neu.txt',exact:true}).click();await expect(trigger()).toHaveAccessibleName('Dokumenteneingang: 1');
  await inbox.getByRole('button',{name:'Schließen',exact:true}).click();await page.locator('#app-navigation').getByRole('link',{name:'Daten & Backups',exact:true}).click();const dataFrame=page.frameLocator('iframe[title="Daten & Backups"]:not([hidden])');await clickInFrame(dataFrame.locator('#documentInboxSettings'));await expect(settings).toBeVisible();await expect(settings.getByRole('textbox',{name:'Eingangsordner',exact:true})).toHaveValue(folder);
  let nativeCalls=0,releaseNative;const nativeGate=new Promise(resolve=>releaseNative=resolve);
  await page.route('**/api/document-inbox/native-folder',async route=>{
   nativeCalls++;assert.equal(route.request().method(),'POST');
   if(nativeCalls===1)await nativeGate;
   await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(nativeCalls===2?{cancelled:true}:{cancelled:false,folder:nativeCalls===1?path.join(folder,'Unterordner'):folder})});
  });
  const nativeButton=settings.getByRole('button',{name:'Ordner auswählen',exact:true});
  await nativeButton.click();await expect(nativeButton).toBeDisabled();await expect(settings.getByRole('button',{name:'Schließen',exact:true})).toBeDisabled();releaseNative();
  await expect(settings.getByRole('textbox',{name:'Eingangsordner',exact:true})).toHaveValue(path.join(folder,'Unterordner'));
  await expect(page.getByRole('dialog',{name:'Eingangsordner auswählen',exact:true})).toHaveCount(0);
  assert.equal((await(await page.request.get(base+'/api/document-inbox',{headers})).json()).config.folder,folder,'Native selection must not save settings automatically');
  await nativeButton.click();await expect(nativeButton).toBeEnabled();await expect(settings.getByRole('textbox',{name:'Eingangsordner',exact:true})).toHaveValue(path.join(folder,'Unterordner'));await expect(settings.getByRole('alert')).toHaveCount(0);
  await nativeButton.click();await expect(settings.getByRole('textbox',{name:'Eingangsordner',exact:true})).toHaveValue(folder);assert.equal(nativeCalls,3);await settings.getByRole('button',{name:'Schließen',exact:true}).click();
  // The color scheme switch moved to the system settings; set the stored scheme directly.
  await page.evaluate(()=>localStorage.setItem('mantine-color-scheme-value','dark'));await page.reload();await trigger().click();await expect.poll(()=>inbox.evaluate(n=>getComputedStyle(n).opacity)).toBe('1');await page.screenshot({path:'/tmp/phb-inbox-dark.png'});await inbox.getByRole('button',{name:'Schließen',exact:true}).click();
  await page.setViewportSize({width:390,height:844});await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThan(2);await trigger().click();await expect.poll(()=>inbox.evaluate(n=>getComputedStyle(n).opacity)).toBe('1');await page.screenshot({path:'/tmp/phb-inbox-mobile.png'});await inbox.getByRole('button',{name:'Schließen',exact:true}).click();
  const other=(await(await page.request.post(base+'/api/projects',{data:{title:'Ohne Eingang'}})).json()).project.id;await skipProjectTour(page.request,base,other);await page.goto(base+'/p/'+other+'/kosten');await trigger().click();await expect(inbox).toContainText('Noch kein Eingangsordner für dieses Projekt eingerichtet.');
  assert.deepEqual(errors,[]);console.log('PASS watched-folder settings, counter, explicit classification, standard foreground/background receipt/document flows, originals, hide/restore, settings entry, dark/mobile and project isolation.');
 }finally{await browser.close();fs.rmSync(folder,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
