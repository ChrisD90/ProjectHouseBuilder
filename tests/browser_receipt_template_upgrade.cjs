/* Existing invoices must load with both current and previously rendered markup. */
const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const { skipProjectTour } = require("./browser_helpers.cjs");
const assert=require('node:assert/strict');
const base=process.env.PHB_TEST_URL;
if(!base)throw Error('Use dev/ui_browser_smoke.py.');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 try {
  const seed=await browser.newPage();
  const owner=(await(await seed.request.post(base+'/api/projects',{data:{title:'Belegliste nach Update'}})).json()).project.id;await skipProjectTour(seed.request,base,owner);
  const headers={'X-PHB-Project':String(owner)};
  const uploaded=await seed.request.post(base+'/api/receipts',{headers,multipart:{analysis_mode:'local',file:{name:'Bestandsbeleg.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\nBestandsbeleg')}}});
  assert.equal(uploaded.status(),201,await uploaded.text());
  const rid=(await uploaded.json()).id;
  for(const legacy of [false,true]) {
    const page=await browser.newPage(),errors=[];
    page.on('pageerror',e=>{errors.push(e.message);console.log('PAGE ERROR: '+e.message);});
    // The subpage loads the classic receipt page; serve it as an older template would.
    if(legacy)await page.route(url=>/\/belege\/\d+$/.test(new URL(url).pathname)&&new URL(url).searchParams.has('_classic'),async route=>{
      const response=await route.fetch();
      await route.fulfill({response,body:(await response.text()).replace(/<label id="receiptSelfWorkWrap"[^]*?<\/label>/,'').replace(/<button[^>]*id="openTillReceiptWorkflow"[^]*?<\/button>/,'')});
    });
    await page.goto(base+'/p/'+owner+'/belege');
    const card=page.locator('.receipt-native-card').filter({hasText:'Bestandsbeleg.pdf'});
    await expect(card).toBeVisible();
    await card.locator('.receipt-native-open').click();
    await expect(page).toHaveURL(new RegExp('/belege/'+rid+'$'));
    const frame=page.frameLocator('.frame-slot:not([hidden]) > iframe[title="Belegdetails"]:not([hidden])');
    await expect(frame.locator('#receiptWorkflowDialog')).toBeVisible();
    await expect(frame.locator('#receiptSelfWork')).toHaveCount(1);
    await expect(frame.locator('#openTillReceiptWorkflow')).toHaveCount(1);
    assert.deepEqual(errors,[]);
    await page.close();
  }
  console.log('PASS existing receipt list and review survive current and older HTML after script updates.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
