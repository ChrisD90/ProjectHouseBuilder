/* Filtering must never change offer sums, flags or the rows being saved. */
const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 const page=await browser.newPage({locale:'de-DE',viewport:{width:1500,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 try{
  const base=process.env.PHB_TEST_URL,owner=(await(await page.request.post(base+'/api/projects',{data:{title:'Positionsübersicht'}})).json()).project.id,headers={'X-PHB-Project':String(owner)};
  async function api(method,path,data){const r=await page.request[method](base+path,{data,headers});assert(r.ok(),await r.text());return r.json();}
  const tour=await api('get','/api/project-onboarding');await api('put','/api/project-onboarding',{action:'skip',token:tour.token});
  const company=(await api('post','/api/contractors',{name:'Positionsbetrieb',trade:'Elektro'})).contractor.id;
  const created=await api('post','/api/offers/manual',{contractor_id:company,gross:357,net:300,vat:57,category:'Sonstiges'}),id=created.id;
  const rows=[{...created.offer.positions[0],description:'Standardleistung',net_amount:100,unit_price:100},{number:'2',description:'Selbst ausführen',net_amount:200,own_work:true},{number:'3',description:'Optionale Eigenleistung',net_amount:50,optional_amount:60,optional:true,own_work:true}];
  await api('put','/api/offers/'+id+'/positions',{positions:rows,tax_rate:19,positions_token:created.offer.positions_token});
  await page.goto(base+'/p/'+owner+'/angebote/'+id);const frame=page.frameLocator('iframe.workflow-frame').last();await expect(frame.locator('#offerEditForm [name=gross]')).toHaveValue('357');await frame.locator('#offerExtraTools').evaluate(b=>b.click());
  const dialog=frame.locator('#offerPositionsDialog'),form=dialog.locator('#offerPositionsForm'),overview=form.locator('[data-position-overview]'),filter=form.locator('[data-position-filter]');
  await expect(dialog).toBeVisible();await expect(form.locator('[data-position-row]:visible')).toHaveCount(3);await expect(form.locator('[data-position-row][open]')).toHaveCount(0);
  await expect(overview.locator('strong')).toHaveText(['300,00 €','60,00 €','200,00 €','119,00 €']);
  await expect(form.locator('[data-position-row]').nth(2).locator('[data-position-flags]')).toContainText('Optional · nicht enthalten');await expect(form.locator('[data-position-row]').nth(1).locator('[data-position-flags]')).toContainText('Eigenleistung');
  assert(await form.locator('.offer-position-toolbar').evaluate(el=>{const a=el.querySelector('input').getBoundingClientRect(),b=el.querySelector('select').getBoundingClientRect();return Math.abs(a.top-b.top)<2;}));
  for(const theme of ['light','dark']){await frame.locator('body').evaluate((_,mode)=>window.PHBUI.setTheme(mode),theme);await page.screenshot({path:'/tmp/phb-position-overview-'+theme+'.png'});}
  await filter.selectOption('own');await expect(form.locator('[data-position-row]:visible')).toHaveCount(2);await expect(form.locator('[name=net]')).toHaveValue('300');
  await form.locator('[data-position-search]').fill('Standard');await expect(form.locator('[data-position-row]:visible')).toHaveCount(0);await expect(form.locator('[data-position-filter-empty]')).toBeVisible();
  await form.locator('[data-position-search]').fill('');await filter.selectOption('optional');await expect(form.locator('[data-position-row]:visible')).toHaveCount(1);await expect(form.locator('[name=gross]')).toHaveValue('357');
  await dialog.locator('#saveOfferPositions').evaluate(b=>b.click());await expect(dialog).toBeHidden();
  const saved=(await api('get','/api/offers')).offers.find(o=>o.id===id);assert.equal(saved.net,300);assert.equal(saved.gross,357);assert.equal(saved.positions.length,3);assert.equal(saved.positions[1].own_work,true);assert.equal(saved.positions[2].own_work,true);assert.equal(saved.positions[2].optional,true);
  await frame.locator('#offerExtraTools').evaluate(b=>b.click());await filter.selectOption('optional');
  await form.locator('[data-position-row]').first().locator('[data-position-field=description]').evaluate(el=>{el.value='';el.dispatchEvent(new Event('input',{bubbles:true}));});
  await expect(dialog.locator('#saveOfferPositions')).toBeDisabled();await frame.locator('#offerPositionsValidation [data-jump-live-position]').first().evaluate(b=>b.click());await expect(filter).toHaveValue('all');await expect(form.locator('[data-position-row]').first()).toBeVisible();
  assert.deepEqual(errors,[]);console.log('PASS optional/DIY sum meanings, one-line filters, unchanged totals and saved hidden rows, hidden validation reveal.');
 }catch(error){console.error(errors);await page.screenshot({path:'/tmp/phb-position-overview-debug.png'});throw error;}finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
