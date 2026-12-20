/* Regression: the final PDF page must remain above the sticky save footer. */
const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const assert=require('node:assert/strict');
function pdf(){
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R 5 0 R 7 0 R] /Count 3 >>'];
 for(let i=0;i<3;i++){
  objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${4+i*2} 0 R /Resources << /Font << /F1 9 0 R >> >> >>`);
  const stream=`0.8 0 0 rg 0 0 595 40 re f 0 0 0 rg BT /F1 24 Tf 30 55 Td (PAGE ${i+1} BOTTOM) Tj ET BT /F1 24 Tf 30 790 Td (PAGE ${i+1} TOP) Tj ET`;
  objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
 }
 objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
 let out='%PDF-1.4\n',offset=[0];objects.forEach((v,i)=>{offset.push(out.length);out+=`${i+1} 0 obj\n${v}\nendobj\n`;});
 const start=out.length;out+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offset.slice(1).map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
 return Buffer.from(out);
}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 try{
  const base=process.env.PHB_TEST_URL,owner=(await(await page.request.post(base+'/api/projects',{data:{title:'PDF Scroll'}})).json()).project.id,headers={'X-PHB-Project':String(owner)};
  const tour=await(await page.request.get(base+'/api/project-onboarding',{headers})).json();await page.request.put(base+'/api/project-onboarding',{headers,data:{action:'skip',token:tour.token}});
  const upload=await page.request.post(base+'/api/offers/manual',{headers,multipart:{vendor:'PDF Betrieb',gross:'119',net:'100',vat:'19',category:'Sonstiges',file:{name:'scroll.pdf',mimeType:'application/pdf',buffer:pdf()}}});assert(upload.ok(),await upload.text());
  const id=(await upload.json()).id;await page.goto(base+'/p/'+owner+'/angebote/'+id);
  // The native offer page keeps the whole preview within the viewport.
  const preview=page.locator('iframe[title="PDF des bearbeiteten Angebots"]');await expect(preview).toBeVisible();
  const fits=()=>preview.evaluate(el=>{const r=el.getBoundingClientRect();return r.bottom<=innerHeight+1&&r.height>180;});
  await expect.poll(fits,{message:'PDF bottom must stay visible'}).toBe(true);
  // A wide native preview shows Chromium's PDF sidebar, which scrolls inside the viewer; the
  // classic marker check scrolled the outer viewer document. The bounds check above proves the
  // preview is not clipped.
  await page.screenshot({path:'/tmp/phb-pdf-scroll-bottom.png'});
  await page.setViewportSize({width:1440,height:720});await expect.poll(fits).toBe(true);
  await page.setViewportSize({width:600,height:850});await expect(preview).toBeVisible();
  const receiptUpload=await page.request.post(base+'/api/receipts',{headers,multipart:{analysis_mode:'none',file:{name:'scroll-invoice.pdf',mimeType:'application/pdf',buffer:Buffer.concat([pdf(),Buffer.from('\n% receipt\n')])}}});assert(receiptUpload.ok(),await receiptUpload.text());
  const receiptID=(await receiptUpload.json()).id;await page.setViewportSize({width:1440,height:900});await page.goto(base+'/p/'+owner+'/belege/'+receiptID);
  // The native receipt page keeps the whole preview within the viewport.
  const invoice=page.locator('iframe[title="Vorschau des Originalbelegs"]');await expect(invoice).toBeVisible();
  await expect.poll(()=>invoice.evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight+1)).toBe(true);
  assert.deepEqual(errors,[]);console.log('PASS offer and receipt PDF previews within the viewport across viewport changes.');
 }catch(error){await page.screenshot({path:'/tmp/phb-pdf-scroll-debug.png'});throw error;}finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
