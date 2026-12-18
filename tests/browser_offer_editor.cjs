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
  const created=await api('post','/api/offers/manual',{contractor_id:company,gross:1190,net:1000,vat:190,category:'Elektro'}),id=created.id;
  await page.goto(base+'/p/'+owner+'/angebote?offer_id='+id);
  const detail=base+'/p/'+owner+'/angebote/'+id,list=page.frameLocator('iframe[title="Angebote"]:not([hidden])');
  await expect(page).toHaveURL(detail);
  const frame=page.frameLocator('.frame-slot:not([hidden]) > iframe[title="Angebotsdetails"]:not([hidden])'),editor=frame.locator('#offerEditDialog'),form=editor.locator('#offerEditForm');
  await expect(editor).toBeVisible();await expect(form.locator('[data-offer-tax]')).toHaveValue('19');
  await expect(editor.getByRole('button',{name:'Abbrechen',exact:true})).toHaveCount(0);await expect(form.locator('[name=budget_line_id]')).toHaveCount(0);await expect(editor.locator('.offer-billing,.offer-attachments')).toHaveCount(0);await expect(editor.locator('#offerDocumentsCount')).toBeHidden();
  const rowNames=await form.locator('.offer-field-row').evaluateAll(rows=>rows.map(row=>[...row.querySelectorAll('input[name],select[name]')].map(input=>input.name)));assert.deepEqual(rowNames,[['contractor_id','category'],['number','issued','expires'],['amounts_token','gross','amount_tax_rate','net','vat']]);
  assert(await form.locator('.offer-amount-row input').evaluateAll(all=>{const inputs=all.filter(node=>node.getClientRects().length);return Math.max(...inputs.map(node=>node.getBoundingClientRect().top))-Math.min(...inputs.map(node=>node.getBoundingClientRect().top))<2;}),'Betragsfelder müssen gleichmäßig ausgerichtet sein.');
  await clickInFrame(editor.locator('#openOfferVersionHistory'));const history=frame.locator('#offerVersionHistoryDialog');await expect(history).toBeVisible();await expect(history).toContainText('Version 1');
  await clickInFrame(history.locator('#closeOfferVersionHistory'));await expect(editor).toBeVisible();
  await clickInFrame(editor.locator('#openOfferVersionUpload'));const upload=frame.locator('#offerVersionUploadDialog');await expect(upload).toBeVisible();await expect(upload.locator('input[type=file]')).toBeVisible();
  await clickInFrame(upload.locator('#closeOfferVersionUpload'));await expect(editor).toBeVisible();
  await form.locator('[name=gross]').fill('2380');await expect(form.locator('[name=net]')).toHaveValue('2.000');await expect(form.locator('[name=vat]')).toHaveValue('380');
  await form.locator('[name=net]').fill('1000');await expect(form.locator('[name=gross]')).toHaveValue('1.190');
  await form.locator('[data-offer-tax]').selectOption('7');await expect(form.locator('[name=gross]')).toHaveValue('1.070');await expect(form.locator('[name=vat]')).toHaveValue('70');
  await form.locator('[data-offer-tax]').selectOption('0');await expect(form.locator('[name=gross]')).toHaveValue('1.000');await expect(form.locator('[name=vat]')).toHaveValue('0');
  await form.locator('[data-offer-tax]').selectOption('manual');// Manual tax keeps the entered VAT: a new gross moves net, a new VAT moves gross.
  await form.locator('[name=gross]').fill('1050');await expect(form.locator('[name=net]')).toHaveValue('1.050');
  await form.locator('[name=vat]').fill('50');await expect(form.locator('[name=gross]')).toHaveValue('1.100');await expect(form.locator('[data-offer-tax]')).toHaveValue('manual');
  await form.locator('[name=net]').fill('1000');await expect(form.locator('[name=gross]')).toHaveValue('1.050');await expect(form.locator('[name=vat]')).toHaveValue('50');
  await form.locator('[name=notes]').fill('Nicht beim Anhängen verlieren');
  await clickInFrame(editor.locator('#openOfferDocuments'));const documents=frame.locator('#offerDocumentsDialog');await documents.locator('[name=files]').setInputFiles({name:'Zusatz.txt',mimeType:'text/plain',buffer:Buffer.from('Zusatzvereinbarung')});
  await clickInFrame(documents.getByRole('button',{name:'Anhänge hochladen',exact:true}));await expect(documents.locator('.offer-attachment-row')).toHaveCount(1);await expect(editor.locator('#offerDocumentsCount')).toHaveText('1');await clickInFrame(documents.locator('#closeOfferDocuments'));await expect(editor).toBeVisible();
  await expect(form.locator('[name=notes]')).toHaveValue('Nicht beim Anhängen verlieren');await expect(form.locator('[name=gross]')).toHaveValue('1.050');
  // The offer subpage keeps its editor open after saving.
  const alert=frame.locator('dialog.phb-messagebox[open]');
  await clickInFrame(editor.getByRole('button',{name:'Speichern',exact:true}));await expect(alert).toContainText('Angebotsangaben gespeichert.');await clickInFrame(alert.getByRole('button',{name:'OK',exact:true}));await expect(editor).toBeVisible();await expect(page).toHaveURL(detail);
  const offer=(await api('get','/api/offers')).offers.find(o=>o.id===id);assert.equal(offer.gross,1050);assert.equal(offer.net,1000);assert.equal(offer.vat,50);assert.equal(offer.attachments.length,1);assert.equal(offer.notes,'Nicht beim Anhängen verlieren');
  await page.reload();await expect(editor).toBeVisible();await expect(form.locator('[data-offer-tax]')).toHaveValue('manual');
  await clickInFrame(editor.locator('#closeOfferEdit'));await expect(page).toHaveURL(base+'/p/'+owner+'/angebote');
  await clickInFrame(list.locator('[data-offer-edit="'+id+'"]'));await expect(page).toHaveURL(detail);await expect(editor).toBeVisible();
  for(const theme of ['light','dark']){await frame.locator('body').evaluate((_,mode)=>window.PHBUI.setTheme(mode),theme);await editor.screenshot({path:'/tmp/phb-offer-editor-'+theme+'.png'});}
  await page.setViewportSize({width:390,height:844});await expect(editor.locator('#closeOfferEdit')).toBeInViewport();await expect(editor.getByRole('button',{name:'Speichern',exact:true})).toBeInViewport();
  assert(await editor.evaluate(node=>node.scrollWidth<=node.clientWidth+1));await editor.screenshot({path:'/tmp/phb-offer-editor-mobile.png'});
  await page.setViewportSize({width:1440,height:1000});await clickInFrame(editor.locator('#closeOfferEdit'));await expect(page).toHaveURL(base+'/p/'+owner+'/angebote');
  await api('patch','/api/offers/'+id,{status:'Angenommen'});
  const item=(await api('get','/api/costs')).items.find(item=>item.offer_id===id);
  const uploaded=await page.request.post(base+'/api/receipts',{headers,multipart:{analysis_mode:'none',file:{name:'Teilrechnung.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\nTeilrechnung')}}});assert(uploaded.ok(),await uploaded.text());
  const rid=(await uploaded.json()).id;
  await api('patch','/api/receipts/'+rid,{supplier:'Testfirma',invoice_number:'Teil-1',document_date:'2026-11-10',assignment_type:'Angebot',cost_item_id:item.id,gross_amount:420,paid_amount:210,book_now:true});
  await page.reload();const card=list.locator('[data-offer-card="'+id+'"]');
  await expect(card.locator('.offer-tile-paid')).toHaveText('20 % bezahlt');await expect(card.locator('[role=progressbar]')).toHaveAttribute('aria-valuenow','20');
  // offsetHeight is unaffected by the shell's 80 % zoom around the frame.
  assert(await card.evaluate(node=>node.offsetHeight===parseFloat(getComputedStyle(node.parentElement).getPropertyValue('--offer-row-height'))),'Offer cards keep the fixed list row height.');
  assert(await card.evaluate(node=>{const progress=node.querySelector('.offer-tile-paid').getBoundingClientRect(),footer=node.querySelector('.offer-tile-actions').getBoundingClientRect();return progress.bottom<=footer.top&&node.scrollHeight<=node.clientHeight;}));
  await list.locator('#offerList').screenshot({path:'/tmp/phb-offer-payment-progress.png'});
  await clickInFrame(card.locator('[data-offer-details]'));await expect(page).toHaveURL(detail);await expect(editor.locator('.offer-billing')).toHaveCount(0);await expect(editor).not.toContainText('Ursprüngliches Angebot:');
  await clickInFrame(editor.locator('#openOfferDocuments'));await expect(documents.locator('.offer-attachment-row')).toHaveCount(1);
  await clickInFrame(documents.locator('[data-attachment-delete]'));await clickInFrame(frame.locator('dialog.phb-messagebox').getByRole('button',{name:'Bestätigen',exact:true}));await expect(documents.locator('.offer-attachment-row')).toHaveCount(0);await expect(editor.locator('#offerDocumentsCount')).toBeHidden();
  await clickInFrame(documents.locator('#closeOfferDocuments'));await expect(editor).toBeVisible();
  await form.locator('[name=notes]').fill('Auch nach dem Löschen speicherbar');await clickInFrame(editor.getByRole('button',{name:'Speichern',exact:true}));await expect(alert).toContainText('Angebotsangaben gespeichert.');await clickInFrame(alert.getByRole('button',{name:'OK',exact:true}));await expect(editor).toBeVisible();
  assert.deepEqual(errors,[]);console.log('PASS same editor from URL/card/pencil, stacked version actions, header document list and counters preserving edits, VAT calculation both directions and manual mode, save, paid-versus-billed progress in unchanged card height and responsive themes.');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
