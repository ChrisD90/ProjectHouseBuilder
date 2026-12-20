// Offer list tile: paid-versus-billed progress in an unchanged card height; the card opens the native page.
const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const { skipProjectTour, clickInFrame } = require("./browser_helpers.cjs");
const assert=require('node:assert/strict');
const base=process.env.PHB_TEST_URL;
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];page.on('pageerror',error=>errors.push(error.message));
  const owner=(await(await page.request.post(base+'/api/projects',{data:{title:'Angebotseditor'}})).json()).project.id,headers={'X-PHB-Project':String(owner)};
  await skipProjectTour(page.request,base,owner);
  async function api(method,path,data){const response=await page.request[method](base+path,{headers,data});assert(response.ok(),await response.text());return response.json();}
  const company=(await api('post','/api/contractors',{name:'Testfirma',trade:'Elektro'})).contractor.id;
  const id=(await api('post','/api/offers/manual',{contractor_id:company,gross:1050,net:1000,vat:50,category:'Elektro'})).id;
  const detail=base+'/p/'+owner+'/angebote/'+id,list=page.frameLocator('iframe[title="Angebote"]:not([hidden])');
  await api('patch','/api/offers/'+id,{status:'Angenommen'});
  const item=(await api('get','/api/costs')).items.find(item=>item.offer_id===id);
  const uploaded=await page.request.post(base+'/api/receipts',{headers,multipart:{analysis_mode:'none',file:{name:'Teilrechnung.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\nTeilrechnung')}}});assert(uploaded.ok(),await uploaded.text());
  const rid=(await uploaded.json()).id;
  await api('patch','/api/receipts/'+rid,{supplier:'Testfirma',invoice_number:'Teil-1',document_date:'2026-11-10',assignment_type:'Angebot',cost_item_id:item.id,gross_amount:420,paid_amount:210,book_now:true});
  await page.goto(base+'/p/'+owner+'/angebote');const card=list.locator('[data-offer-card="'+id+'"]');
  await expect(card.locator('.offer-tile-paid')).toHaveText('20 % bezahlt');await expect(card.locator('[role=progressbar]')).toHaveAttribute('aria-valuenow','20');
  // offsetHeight is unaffected by the shell's 80 % zoom around the frame.
  assert(await card.evaluate(node=>node.offsetHeight===parseFloat(getComputedStyle(node.parentElement).getPropertyValue('--offer-row-height'))),'Offer cards keep the fixed list row height.');
  assert(await card.evaluate(node=>{const progress=node.querySelector('.offer-tile-paid').getBoundingClientRect(),footer=node.querySelector('.offer-tile-actions').getBoundingClientRect();return progress.bottom<=footer.top&&node.scrollHeight<=node.clientHeight;}));
  await list.locator('#offerList').screenshot({path:'/tmp/phb-offer-payment-progress.png'});
  await clickInFrame(card.locator('[data-offer-details]'));await expect(page).toHaveURL(detail);
  await expect(page.getByRole('heading',{level:1})).toHaveText('Angebot #'+id+' bearbeiten');await expect(page.getByLabel('Status: Angenommen')).toBeVisible();
  await expect(page.getByRole('button',{name:'Annahme zurücknehmen',exact:true})).toBeVisible();
  assert.deepEqual(errors,[]);console.log('PASS paid-versus-billed progress in unchanged card height and the card opening the native offer page.');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
