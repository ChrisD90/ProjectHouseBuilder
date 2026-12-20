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
  const id=(await upload.json()).id;await page.goto(base+'/p/'+owner+'/angebote/'+id);const frame=page.frameLocator('iframe.workflow-frame').last();
  await expect(frame.locator('#offerEditPdfFrame')).toBeVisible();
  async function noOverlap(){return frame.locator('#offerEditPdfFrame').evaluate(el=>{
   const rect=el.getBoundingClientRect(),footer=document.querySelector('.offer-editor-footer').getBoundingClientRect();
   return {bottom:rect.bottom,limit:Math.min(innerHeight,footer.top),height:rect.height};
  });}
  await expect.poll(async()=>{const r=await noOverlap();return r.bottom<=r.limit+1&&r.height>180;},{message:'PDF bottom must be visible above the save footer'}).toBe(true);
  // Native viewer has its own scroll document. Check its actual final scroll position.
  await expect.poll(()=>page.frames().some(f=>f.url().startsWith('chrome-extension:'))).toBe(true);
  const content=()=>page.frames().filter(f=>f.url().includes('/preview?')).at(-1);
  await expect.poll(async()=>content()?content().evaluate(()=>document.documentElement.scrollHeight>innerHeight):false).toBe(true);
  await content().evaluate(()=>scrollTo(0,document.documentElement.scrollHeight));
  await expect.poll(()=>content().evaluate(()=>Math.abs(document.documentElement.scrollHeight-innerHeight-scrollY))).toBeLessThanOrEqual(1);
  await page.waitForTimeout(500);
  const shot='/tmp/phb-pdf-scroll-bottom.png';await page.screenshot({path:shot});
  const box=await frame.locator('#offerEditPdfFrame').evaluate(el=>{
   const r=el.getBoundingClientRect(),host=window.frameElement.getBoundingClientRect(),scale=host.height/innerHeight;
   return [host.left+(r.left+r.width*.65)*scale,host.top+r.bottom*scale-65,r.width*.2*scale,60].map(Math.round);
  });
  // Verify the rendered end marker, not merely a scrollTop reported by Chromium.
  require('node:child_process').execFileSync(require('node:path').resolve(__dirname,'../.venv/bin/python'),['-c',
   'from PIL import Image; import sys; x,y,w,h=map(int,sys.argv[2:]); im=Image.open(sys.argv[1]).convert("RGB").crop((x,y,x+w,y+h)); red=sum(r>150 and g<70 and b<70 for r,g,b in im.getdata()); assert red>w*h*.08, "Last PDF page bottom marker is clipped"',shot,...box.map(String)]);

  await page.setViewportSize({width:1440,height:720});await expect.poll(async()=>{const r=await noOverlap();return r.bottom<=r.limit+1;}).toBe(true);
  await frame.locator('body').evaluate(()=>window.PHBDisplay.set({density:'comfortable'}));await expect.poll(async()=>{const r=await noOverlap();return r.bottom<=r.limit+1;}).toBe(true);
  await page.setViewportSize({width:600,height:850});
  await expect.poll(()=>frame.locator('#offerEditPdfFrame').evaluate(el=>el.style.maxHeight)).toBe('');
  const receiptUpload=await page.request.post(base+'/api/receipts',{headers,multipart:{analysis_mode:'none',file:{name:'scroll-invoice.pdf',mimeType:'application/pdf',buffer:Buffer.concat([pdf(),Buffer.from('\n% receipt\n')])}}});assert(receiptUpload.ok(),await receiptUpload.text());
  const receiptID=(await receiptUpload.json()).id;await page.setViewportSize({width:1440,height:900});await page.goto(base+'/p/'+owner+'/belege/'+receiptID);
  // The native receipt page keeps the whole preview within the viewport.
  const invoice=page.locator('iframe[title="Vorschau des Originalbelegs"]');await expect(invoice).toBeVisible();
  await expect.poll(()=>invoice.evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight+1)).toBe(true);
  assert.deepEqual(errors,[]);console.log('PASS PDF footer visibility, final native PDF scroll position and viewport/density changes.');
 }catch(error){await page.screenshot({path:'/tmp/phb-pdf-scroll-debug.png'});throw error;}finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
