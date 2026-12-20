/* Calendar fields and live totals on the manual capture path of the offer list; disposable database only. */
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
  // Expiry reminder, dates, tax modes and saved totals of the offer page: browser_offer_detail_workflows.cjs.
  await page.goto(base+'/p/'+owner+'/angebote');
  const list=page.frameLocator('iframe.workflow-frame').last();await list.locator('#openOfferWorkflow').evaluate(button=>button.click());await list.locator('#offerMethodManual').evaluate(button=>button.click());
  const manual=list.locator('#offerManualForm');await manual.locator('[name=gross]').fill('119');await expect(manual.locator('[name=net]')).toHaveValue('100');await expect(manual.locator('[name=net]')).toBeVisible();await expect(manual.locator('[name=issued]')).toHaveAttribute('type','date');
  assert.deepEqual(errors,[]);console.log('PASS calendar date fields and live gross/net on manual entry.');
 }catch(error){await page.screenshot({path:'/tmp/phb-offer-dates-tax-debug.png'});throw error;}finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
