/* Focused date/expiry and atomic amount-save workflow; disposable database only. */
const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 const page=await browser.newPage({locale:'de-DE',viewport:{width:1500,height:1000}});
 try{
  const base=process.env.PHB_TEST_URL,errors=[];page.on('pageerror',e=>errors.push(e.message));
  async function api(method,path,data,headers){const r=await page.request[method](base+path,{data,headers});assert(r.ok(),await r.text());return r.json();}
  const owner=(await api('post','/api/projects',{title:'Angebotsfristen'})).project.id,headers={'X-PHB-Project':String(owner)};
  const tour=await api('get','/api/project-onboarding',undefined,headers);await api('put','/api/project-onboarding',{action:'skip',token:tour.token},headers);
  const company=(await api('post','/api/contractors',{name:'Fristenbetrieb',trade:'Elektro'},headers)).contractor.id;
  const expires=new Date();expires.setDate(expires.getDate()+3);const end=expires.toLocaleDateString('sv-SE');
  const made=await api('post','/api/offers/manual',{contractor_id:company,gross:1190,net:1000,vat:190,category:'Sonstiges',issued:'03.12.2026',expires:end},headers),id=made.id;
  await page.goto(base+'/p/'+owner+'/angebote');
  await page.getByRole('button',{name:'Angebote laufen bald ab',exact:true}).click();
  const modal=page.getByRole('dialog',{name:'Angebote laufen bald ab'});await expect(modal).toContainText('Fristenbetrieb');await expect(modal).toContainText('In 3 Tagen');
  await modal.getByRole('button',{name:'Öffnen',exact:true}).click();await expect(page).toHaveURL(new RegExp('/angebote/'+id+'$'));
  const frame=page.frameLocator('iframe.workflow-frame').last(),form=frame.locator('#offerEditForm');
  await expect(form.locator('[name=issued]')).toHaveAttribute('type','date');await expect(form.locator('[name=issued]')).toHaveValue('2026-12-03');await expect(form.locator('[name=expires]')).toHaveValue(end);
  for(const [format,text] of [['de','03.12.2026'],['iso','2026-12-03'],['slash','03/12/2026']]){
   await form.evaluate((_,format)=>window.PHBDisplay.set({dateFormat:format}),format);
   await expect.poll(()=>form.locator('[name=issued]').evaluate(el=>decodeURIComponent(el.style.backgroundImage))).toContain(text);
  }
  await form.locator('[name=gross]').fill('2.380');await expect(form.locator('[name=net]')).toHaveValue('2.000');
  await form.locator('[data-offer-tax]').selectOption('7');await expect(form.locator('[name=net]')).toHaveValue('2.224,3');
  await form.locator('[data-offer-tax]').selectOption('0');await expect(form.locator('[name=net]')).toHaveValue('2.380');await expect(form.locator('[name=vat]')).toHaveValue('0');
  await frame.locator('button[form=offerEditForm]').evaluate(button=>button.click());
  const confirmation=frame.locator('dialog.phb-messagebox[open]');await expect(confirmation).toBeVisible();await confirmation.getByRole('button',{name:'OK',exact:true}).evaluate(button=>button.click());
  const saved=(await api('get','/api/offers',undefined,headers)).offers.find(o=>o.id===id);
  assert.equal(saved.gross,2380);assert.equal(saved.net,2380);assert.equal(saved.vat,0);assert.equal(saved.positions[0].net_amount,2380);assert.equal(saved.positions[0].id,made.offer.positions[0].id);
  await expect(form.locator('[data-offer-tax]')).toHaveValue('0');
  await page.screenshot({path:'/tmp/phb-offer-dates-tax.png'});
  const split=await api('put','/api/offers/'+id+'/positions',{positions:[{...saved.positions[0],quantity:5,unit_price:200,net_amount:1000},{number:'2',description:'Zweite Leistung',net_amount:1380,optional:false}],tax_rate:0,positions_token:saved.positions_token},headers);
  await page.reload();await expect(form.locator('[name=gross]')).toBeEditable();
  await form.locator('[name=gross]').fill('2.500');await expect(form.locator('[name=net]')).toHaveValue('2.500');await expect(form.locator('[data-offer-amount-hint]')).toContainText('Abweichung');
  await frame.locator('button[form=offerEditForm]').evaluate(button=>button.click());await expect(confirmation).toBeVisible();await confirmation.getByRole('button',{name:'OK',exact:true}).evaluate(button=>button.click());
  const corrected=(await api('get','/api/offers',undefined,headers)).offers.find(o=>o.id===id);
  assert.equal(corrected.gross,2500);assert.equal(corrected.net,2500);assert.equal(corrected.reconciled,false);assert.deepEqual(corrected.positions,split.offer.positions);
  await frame.locator('#offerExtraTools').evaluate(button=>button.click());await expect(frame.locator('#offerPositionsForm')).toContainText('Separat korrigierter Gesamtbetrag');await frame.locator('#closeOfferPositions').evaluate(button=>button.click());
  // Calendar fields and live totals also exist on the manual capture path.
  await frame.locator('#closeOfferEdit').evaluate(button=>button.click());await expect(page).toHaveURL(new RegExp('/angebote$'));
  const list=page.frameLocator('iframe.workflow-frame').last();await list.locator('#openOfferWorkflow').evaluate(button=>button.click());await list.locator('#offerMethodManual').evaluate(button=>button.click());
  const manual=list.locator('#offerManualForm');await manual.locator('[name=gross]').fill('119');await expect(manual.locator('[name=net]')).toHaveValue('100');await expect(manual.locator('[name=net]')).toBeVisible();await expect(manual.locator('[name=issued]')).toHaveAttribute('type','date');
  assert.deepEqual(errors,[]);console.log('PASS expiry notification and deep link, legacy date conversion, display settings, gross/net with selectable VAT, atomic baseline save and manual entry.');
 }catch(error){await page.screenshot({path:'/tmp/phb-offer-dates-tax-debug.png'});throw error;}finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
