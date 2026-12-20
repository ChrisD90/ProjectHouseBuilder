// Native offer detail page: details, amounts, positions, import, documents, versions and
// acceptance reversal through the UI, checked against the API.
const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const { skipProjectTour } = require("./browser_helpers.cjs");
const assert=require('node:assert/strict');
const base=process.env.PHB_TEST_URL;
if(!base)throw Error('Use dev/ui_browser_smoke.py.');
const plain=text=>String(text).replace(/\u00a0/g,' ');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 const page=await browser.newPage({locale:'de-DE',viewport:{width:1440,height:1000}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 try{
  const owner=(await(await page.request.post(base+'/api/projects',{data:{title:'Angebotsdetails'}})).json()).project.id;
  await skipProjectTour(page.request,base,owner);
  const headers={'X-PHB-Project':String(owner)};
  async function api(method,path,data,options={}){const r=await page.request[method](base+path,{headers,data,...options});assert(r.ok(),await r.text());return r.json();}
  const offer=async()=>(await api('get','/api/offers')).offers.find(o=>o.id===id);
  const company=(await api('post','/api/contractors',{name:'Testfirma',trade:'Elektro'})).contractor.id;
  const expires=new Date();expires.setDate(expires.getDate()+3);const end=expires.toLocaleDateString('sv-SE');
  const made=await api('post','/api/offers/manual',{contractor_id:company,gross:1190,net:1000,vat:190,category:'Elektro',issued:'03.12.2026',expires:end}),id=made.id;
  const detail=base+'/p/'+owner+'/angebote/'+id;
  const confirm=page.getByRole('dialog',{name:'Bitte bestätigen'});
  const form=page.getByRole('form',{name:'Angebot bearbeiten'});
  const field=name=>form.getByRole('textbox',{name,exact:true});
  const status=text=>page.getByRole('status').filter({hasText:text});
  async function choose(target,option){await target.click();await page.getByRole('option',{name:option,exact:true}).click();}
  const save=()=>form.getByRole('button',{name:'Speichern',exact:true}).click();

  // The expiry reminder opens the native page.
  await page.goto(base+'/p/'+owner+'/angebote');
  await page.getByRole('button',{name:'Angebote laufen bald ab',exact:true}).click();
  const expiring=page.getByRole('dialog',{name:'Angebote laufen bald ab'});await expect(expiring).toContainText('In 3 Tagen');
  await expiring.getByRole('button',{name:'Öffnen',exact:true}).click();await expect(page).toHaveURL(detail);
  await expect(page.getByRole('heading',{level:1})).toHaveText('Angebot #'+id+' bearbeiten');
  await expect(page.getByLabel('Status: Zum Vergleich')).toBeVisible();
  await expect(page.getByLabel('Datum',{exact:true})).toHaveValue('2026-12-03');
  await expect(page.getByLabel('Gültig bis',{exact:true})).toHaveValue(end);
  await expect(field('Angebot brutto')).toHaveValue('1190,00');await expect(field('Angebot Umsatzsteuer')).toHaveCount(0);

  // Gross and net follow each other with the chosen rate; manual VAT keeps the entered tax.
  await field('Angebot brutto').fill('2380');await expect(field('Angebot netto')).toHaveValue('2000,00');
  await choose(field('Umsatzsteuersatz'),'7 %');await expect(field('Angebot netto')).toHaveValue('2224,30');
  await choose(field('Umsatzsteuersatz'),'Manuell / gemischt');await expect(field('Angebot Umsatzsteuer')).toHaveValue('155,70');
  await field('Angebot Umsatzsteuer').fill('100');await expect(field('Angebot brutto')).toHaveValue('2324,30');
  await field('Angebot brutto').fill('2380');await expect(field('Angebot netto')).toHaveValue('2280,00');
  await choose(field('Umsatzsteuersatz'),'0 % / keine Umsatzsteuer');
  await expect(field('Angebot netto')).toHaveValue('2380,00');await expect(field('Angebot Umsatzsteuer')).toHaveCount(0);
  // Unsaved input blocks leaving the page.
  await page.getByRole('button',{name:'Zurück zu Angeboten',exact:true}).click();
  await expect(confirm).toContainText('Ungespeicherte Änderungen verwerfen');
  await confirm.getByRole('button',{name:'Abbrechen',exact:true}).click();await expect(page).toHaveURL(detail);
  await save();await expect(status('Angebotsangaben gespeichert.')).toBeVisible();
  let saved=await offer();
  assert.deepEqual([saved.gross,saved.net,saved.vat,saved.positions[0].net_amount,saved.positions[0].id],[2380,2380,0,2380,made.offer.positions[0].id]);
  await page.reload();await expect(field('Umsatzsteuersatz')).toHaveValue('0 % / keine Umsatzsteuer');

  // Several positions: a corrected total is kept apart and flagged.
  const rows=[{...saved.positions[0],description:'Standardleistung',net_amount:100,unit_price:100,quantity:1},{number:'2',description:'Selbst ausführen',net_amount:200,own_work:true},{number:'3',description:'Optionale Eigenleistung',net_amount:50,optional_amount:60,optional:true,own_work:true}];
  await api('put','/api/offers/'+id+'/positions',{positions:rows,tax_rate:19,positions_token:saved.positions_token});
  await page.reload();await expect(field('Angebot brutto')).toHaveValue('357,00');
  await expect(status('Einzelpositionen:')).toContainText('300,00');
  await field('Angebot brutto').fill('400');await expect(status('Einzelpositionen:')).toContainText('Abweichung');
  await save();await expect(status('Angebotsangaben gespeichert.')).toBeVisible();
  saved=await offer();assert.equal(saved.gross,400);assert.equal(saved.positions.length,3);assert.equal(saved.positions[0].net_amount,100);

  // Positions dialog: sum meanings, filters, validation jump and save.
  await form.getByRole('button').first().waitFor();
  await page.getByRole('button',{name:'Positionen',exact:true}).click();
  const positions=page.getByRole('dialog',{name:'Positionen · Testfirma'});
  await expect(positions).toContainText('Separat korrigierter Gesamtbetrag');
  const metrics=plain(await positions.locator('.mantine-SimpleGrid-root').nth(1).innerText());
  for(const value of ['300,00 €','60,00 €','200,00 €','119,00 €'])assert(metrics.includes(value),metrics);
  const count=positions.getByLabel('Sichtbare Positionen');await expect(count).toHaveText('3 / 3');
  await choose(positions.getByRole('textbox',{name:'Positionsfilter'}),'Eigenleistung');await expect(count).toHaveText('2 / 3');
  await positions.getByRole('textbox',{name:'Positionen suchen'}).fill('Standard');await expect(count).toHaveText('0 / 3');await expect(positions).toContainText('Keine passenden Positionen.');
  await positions.getByRole('textbox',{name:'Positionen suchen'}).fill('');
  await choose(positions.getByRole('textbox',{name:'Positionsfilter'}),'Optional');await expect(count).toHaveText('1 / 3');
  await expect(positions.getByRole('textbox',{name:'Positionssumme brutto'})).toHaveValue('357,00');
  await positions.getByRole('button',{name:'Position 3',exact:true}).click();
  const description=positions.getByRole('textbox',{name:'Leistungsbeschreibung'}).first();
  await description.fill('');
  const saveRows=positions.getByRole('button',{name:'Speichern',exact:true});await expect(saveRows).toBeDisabled();
  const check=positions.getByLabel('Positionen prüfen');await expect(check).toContainText('1 fehlerhafte Position(en)');
  await check.getByRole('button',{name:'Position 3',exact:true}).click();
  await expect(count).toHaveText('3 / 3');await expect(positions.getByRole('textbox',{name:'Positionsfilter'})).toHaveValue('Alle Positionen');
  await description.fill('Optionale Eigenleistung');await expect(saveRows).toBeEnabled();

  // Import: open conflicts block the takeover until decided.
  await positions.getByRole('button',{name:'Positionen importieren',exact:true}).click();
  const importer=page.getByRole('dialog',{name:'Positionen importieren'});
  const csv='Positionsnummer;Beschreibung;Menge;Einheit;Einzelpreis netto;Positionssumme netto;Leistungsgruppe;Optional;Eigenleistung\n4;Neue Position mit einer langen Beschreibung;1;m;10;10;;Nein;Nein\n5;Fehlerhafte Position;1;m;10;99;;Nein;Nein';
  await importer.locator('input[type=file]').setInputFiles({name:'Positionen.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});
  await importer.getByRole('button',{name:'Datei prüfen',exact:true}).click();
  const apply=importer.getByRole('button',{name:'Auswahl übernehmen',exact:true});
  await expect(importer).toContainText('2 Zeilen');await expect(importer).toContainText('Zeile(n) brauchen eine Entscheidung');await expect(apply).toBeDisabled();
  await importer.getByRole('combobox',{name:'Aktion für Zeile 3'}).selectOption('skip');await expect(apply).toBeEnabled();
  await importer.getByRole('textbox',{name:'Positionsnummer für Zeile 2'}).fill('1');await expect(apply).toBeDisabled();
  await importer.getByRole('textbox',{name:'Positionsnummer für Zeile 2'}).fill('4');await expect(apply).toBeEnabled();
  await apply.click();await expect(importer).toBeHidden();
  await expect(positions).toContainText('Import übernommen: 1 hinzugefügt, 0 ersetzt, 1 übersprungen.');await expect(count).toHaveText('4 / 4');
  await saveRows.click();await expect(positions).toBeHidden();await expect(status('Positionen gespeichert.')).toContainText('368,90');
  saved=await offer();assert.equal(saved.positions.length,4);assert.equal(saved.net,310);assert.equal(saved.gross,368.9);
  assert.deepEqual(saved.positions.map(p=>[p.number,p.own_work,p.optional]),[['1',false,false],['2',true,false],['3',true,true],['4',false,false]]);

  // Documents keep unsaved input; the later save is not a false conflict.
  await field('Notizen').fill('Noch nicht gespeichert');
  await page.getByRole('button',{name:'Weitere Dokumente',exact:true}).click();
  const documents=page.getByRole('dialog',{name:'Weitere Dokumente'});
  await documents.locator('input[type=file]').setInputFiles([{name:'Zusatz.txt',mimeType:'text/plain',buffer:Buffer.from('Weitere Vereinbarung')},{name:'Anlage.txt',mimeType:'text/plain',buffer:Buffer.from('Anlage')}]);
  await documents.getByRole('button',{name:'Anhänge hochladen',exact:true}).click();
  await expect(documents.getByRole('row')).toHaveCount(2);await documents.getByRole('button',{name:'Schließen',exact:true}).click();
  await expect(page.getByRole('button',{name:'Weitere Dokumente: 2',exact:true})).toBeVisible();
  await expect(form.getByRole('textbox',{name:'Notizen'})).toHaveValue('Noch nicht gespeichert');
  await save();await expect(status('Angebotsangaben gespeichert.')).toBeVisible();
  saved=await offer();assert.equal(saved.notes,'Noch nicht gespeichert');assert.equal(saved.attachments.length,2);
  assert((await api('get','/api/document-library')).documents.some(row=>row.filename==='Zusatz.txt'&&row.source==='Angebote'));
  await page.getByRole('button',{name:'Weitere Dokumente: 2',exact:true}).click();
  await documents.getByRole('button',{name:'Anhang Zusatz.txt löschen',exact:true}).click();
  await confirm.getByRole('button',{name:'Bestätigen',exact:true}).click();await expect(documents.getByRole('row')).toHaveCount(1);
  await documents.getByRole('button',{name:'Schließen',exact:true}).click();
  await expect(page.getByRole('button',{name:'Weitere Dokumente: 1',exact:true})).toBeVisible();

  // Versions: history lists the current version; uploads wait for saved input.
  await page.getByRole('button',{name:'Versionshistorie anzeigen',exact:true}).click();
  const history=page.getByRole('dialog',{name:'Versionshistorie'});await expect(history).toContainText('Version 1: Aktuelle Version');
  await history.getByRole('button',{name:'Schließen',exact:true}).click();await expect(history).toBeHidden();
  await field('Angebotsnummer').fill('A-2026-7');
  await page.getByRole('button',{name:'Neue PDF-Version hochladen',exact:true}).click();
  await expect(confirm).toContainText('Bitte deine Änderungen zuerst speichern');await confirm.getByRole('button',{name:'OK',exact:true}).click();
  await expect(page.getByRole('dialog',{name:'Neue PDF-Version hochladen'})).toHaveCount(0);

  // A new company is created in the master data and chosen.
  await choose(field('Anbieter / Firma'),'+ Neue Firma in den Stammdaten anlegen …');
  const companyDialog=page.getByRole('dialog',{name:'Firma für das Angebot anlegen?'});
  await companyDialog.getByRole('textbox',{name:'Firmenname'}).fill('Neue Elektro GmbH');
  await companyDialog.getByRole('button',{name:'Firma anlegen und auswählen',exact:true}).click();
  await expect(companyDialog).toBeHidden();await expect(field('Anbieter / Firma')).toHaveValue('Neue Elektro GmbH · Elektro');
  await save();await expect(status('Angebotsangaben gespeichert.')).toBeVisible();
  await expect(page.getByRole('heading',{level:1})).toHaveText('Angebot A-2026-7 bearbeiten');
  saved=await offer();const created=(await api('get','/api/costs')).contractors.find(c=>c.name==='Neue Elektro GmbH');
  assert.equal(saved.contractor_id,created.id);assert.equal(saved.number,'A-2026-7');

  // An accepted offer can be reversed from its page.
  await api('post','/api/offers/'+id+'/accept',undefined,{form:{mode:'offer',confirm:'true'}});
  await page.reload();await expect(page.getByLabel('Status: Angenommen')).toBeVisible();
  await form.getByRole('button',{name:'Annahme zurücknehmen',exact:true}).click();
  await expect(confirm).toContainText('Dies ersetzt keine rechtliche Vertragskündigung.');
  await confirm.getByRole('button',{name:'Bestätigen',exact:true}).click();
  await expect(status('Annahme zurückgenommen.')).toBeVisible();await expect(page.getByLabel('Status: Zum Vergleich')).toBeVisible();
  assert.equal((await offer()).status,'Angebot');

  for(const theme of ['light','dark']){await page.evaluate(mode=>window.PHBUI?.setTheme?.(mode),theme);await page.screenshot({path:'/tmp/phb-offer-detail-'+theme+'.png'});}
  await page.setViewportSize({width:390,height:844});
  await expect(page.getByRole('button',{name:'Zurück zu Angeboten',exact:true})).toBeInViewport();
  await page.screenshot({path:'/tmp/phb-offer-detail-mobile.png'});await page.setViewportSize({width:1440,height:1000});

  // Back to the list; the list card opens the same page again. Unknown ids say so.
  await page.getByRole('button',{name:'Zurück zu Angeboten',exact:true}).click();await expect(page).toHaveURL(base+'/p/'+owner+'/angebote');
  const list=page.frameLocator('iframe[title="Angebote"]:not([hidden])');
  await list.locator('[data-offer-edit="'+id+'"]').evaluate(n=>n.click());await expect(page).toHaveURL(detail);
  await expect(page.getByRole('heading',{level:1})).toHaveText('Angebot A-2026-7 bearbeiten');
  await page.goto(base+'/p/'+owner+'/angebote?offer_id='+id);await expect(page).toHaveURL(detail);
  await page.goto(base+'/p/'+owner+'/angebote/999999');await expect(page.getByText('Dieses Angebot wurde nicht gefunden oder gehört zu einem anderen Projekt.')).toBeVisible();
  assert.deepEqual(errors,[]);
  console.log('PASS native offer page: expiry deep link, dates, VAT in all modes, navigation guard, atomic and separate totals, positions overview/filters/validation, import decisions, documents without false conflicts, versions, new company, acceptance reversal, list round trip and unknown ids.');
 }catch(error){console.error(errors);await page.screenshot({path:'/tmp/phb-offer-detail-failure.png'});throw error;}
 finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
