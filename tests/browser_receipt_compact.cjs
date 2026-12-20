/* Booking is separate from payment; source changes preserve partial amounts. */
const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});const page=await browser.newPage({locale:'de-DE',viewport:{width:1500,height:1100}});
try{
 const base=process.env.PHB_TEST_URL,errors=[];page.on('pageerror',e=>errors.push(e.message));
 async function request(method,path,data,headers={}){const r=await page.request[method](base+path,{data,headers});assert(r.ok(),await r.text());return r.json();}
 const owner=(await request('post','/api/projects',{title:'Kompakte Belegprüfung'})).project.id,headers={'X-PHB-Project':String(owner)};
 const tour=await request('get','/api/project-onboarding',undefined,headers);await request('put','/api/project-onboarding',{action:'skip',token:tour.token},headers);
 const company=(await request('post','/api/contractors',{name:'Kompaktbetrieb',trade:'Elektro'},headers)).contractor.id;
 const big=(await request('post','/api/financing/equity',{name:'Baukonto',opening_balance:1000},headers)).id;
 const small=(await request('post','/api/financing/equity',{name:'Kleine Reserve',opening_balance:20},headers)).id;
 const upload=await page.request.post(base+'/api/receipts',{headers,multipart:{analysis_mode:'none',file:{name:'Pruefrechnung.pdf',mimeType:'application/pdf',buffer:Buffer.from('JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovUHJvZHVjZXIgKHB5cGRmKQo+PgplbmRvYmoKMiAwIG9iago8PAovVHlwZSAvUGFnZXMKL0NvdW50IDEKL0tpZHMgWyA0IDAgUiBdCj4+CmVuZG9iagozIDAgb2JqCjw8Ci9UeXBlIC9DYXRhbG9nCi9QYWdlcyAyIDAgUgo+PgplbmRvYmoKNCAwIG9iago8PAovVHlwZSAvUGFnZQovUmVzb3VyY2VzIDw8Cj4+Ci9NZWRpYUJveCBbIDAuMCAwLjAgNTk1IDg0MiBdCi9QYXJlbnQgMiAwIFIKPj4KZW5kb2JqCnhyZWYKMCA1CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAxNSAwMDAwMCBuIAowMDAwMDAwMDU0IDAwMDAwIG4gCjAwMDAwMDAxMTMgMDAwMDAgbiAKMDAwMDAwMDE2MiAwMDAwMCBuIAp0cmFpbGVyCjw8Ci9TaXplIDUKL1Jvb3QgMyAwIFIKL0luZm8gMSAwIFIKPj4Kc3RhcnR4cmVmCjI1NgolJUVPRgo=','base64')}}});assert(upload.ok(),await upload.text());const rid=(await upload.json()).id;
 await request('patch','/api/receipts/'+rid,{supplier:'Kompaktbetrieb',contractor_id:company,assignment_type:'Betrieb',invoice_number:'R-100',document_date:'2026-12-03',gross_amount:100,net_amount:84.03,vat_amount:15.97},headers);
 await page.goto(base+'/p/'+owner+'/belege/'+rid);
 const form=page.getByRole('form',{name:'Beleg bearbeiten'}),dialog=page.getByRole('dialog',{name:'Bitte bestätigen'});
 const activate=async locator=>{await locator.focus();await locator.press('Enter');};
 async function confirm(yes){await expect(dialog).toBeVisible();await activate(dialog.getByRole('button',{name:yes?'Bestätigen':'Abbrechen',exact:true}));}
 await expect(form.getByRole('button',{name:'Buchen & weiter',exact:true})).toBeVisible();await expect(page.getByRole('tab',{name:'Zahlung'})).toBeDisabled();await expect(form.getByRole('textbox',{name:'Notizen',exact:true})).toBeHidden();
 await page.screenshot({path:'/tmp/phb-receipt-compact-review-light.png'});
 await activate(form.getByRole('button',{name:'Buchen & weiter',exact:true}));await confirm(false);assert.equal((await request('get','/api/receipts/'+rid,undefined,headers)).status,'Entwurf');
 await activate(form.getByRole('button',{name:'Buchen & weiter',exact:true}));await confirm(true);
 const pay=page.getByRole('form',{name:'Zahlung buchen'});await expect(pay).toBeVisible();await expect(page.getByTitle('Vorschau des Originalbelegs')).toBeVisible();
 let row=await request('get','/api/receipts/'+rid,undefined,headers);assert.equal(row.status,'Gebucht');assert.equal(Number(row.paid_amount),0);
 const amount=pay.getByRole('textbox',{name:'Zahlungsbetrag (€)'}),submit=pay.getByRole('button',{name:'Zahlung buchen',exact:true});
 async function pick(name,option){await pay.getByRole('textbox',{name,exact:true}).click();await page.getByRole('option',{name:option}).click();}
 await amount.fill('25');await pick('Finanzierungsart','Eigenkapital');await pick('Konto / Kredit',/^Baukonto/);await expect(amount).toHaveValue('25');
 await pick('Konto / Kredit',/^Kleine Reserve/);await expect(amount).toHaveValue('25');await expect(submit).toBeDisabled();await expect(pay).toContainText('20,00');
 await pick('Konto / Kredit',/^Baukonto/);await expect(submit).toBeEnabled();await activate(submit);await confirm(false);await expect(amount).toBeEnabled();assert.equal(Number((await request('get','/api/receipts/'+rid,undefined,headers)).paid_amount),0);
 await activate(submit);await confirm(true);await expect.poll(async()=>Number((await request('get','/api/receipts/'+rid,undefined,headers)).paid_amount)).toBe(25);
 const finance=await request('get','/api/financing',undefined,headers);assert.equal(finance.payments.filter(x=>x.receipt_id===rid).length,1);assert.equal(finance.equity.find(x=>x.id===big).balance.available,975);
 await expect(page.getByRole('tab',{name:'Rechnungsdaten'})).toBeEnabled();await page.getByRole('tab',{name:'Rechnungsdaten'}).click();await expect(form).toBeVisible();await expect(page.getByLabel('Status: Teilbezahlt')).toBeVisible();
 await form.getByRole('button',{name:/^Notizen/}).click();await form.getByRole('textbox',{name:'Notizen',exact:true}).fill('Korrigierte Notiz');const next=form.getByRole('button',{name:'Speichern & weiter',exact:true});await expect(next).toBeVisible();await activate(next);await expect(pay).toBeVisible();row=await request('get','/api/receipts/'+rid,undefined,headers);assert.equal(row.notes,'Korrigierte Notiz');assert.equal(Number(row.paid_amount),25);
 await page.emulateMedia({colorScheme:'dark'});await page.screenshot({path:'/tmp/phb-receipt-compact-payment-dark.png'});
 const bonUpload=await page.request.post(base+'/api/receipts',{headers,multipart:{analysis_mode:'none',receipt_kind:'Kassenzettel',file:{name:'Bon.pdf',mimeType:'application/pdf',buffer:Buffer.concat([Buffer.from('JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovUHJvZHVjZXIgKHB5cGRmKQo+PgplbmRvYmoKMiAwIG9iago8PAovVHlwZSAvUGFnZXMKL0NvdW50IDEKL0tpZHMgWyA0IDAgUiBdCj4+CmVuZG9iagozIDAgb2JqCjw8Ci9UeXBlIC9DYXRhbG9nCi9QYWdlcyAyIDAgUgo+PgplbmRvYmoKNCAwIG9iago8PAovVHlwZSAvUGFnZQovUmVzb3VyY2VzIDw8Cj4+Ci9NZWRpYUJveCBbIDAuMCAwLjAgNTk1IDg0MiBdCi9QYXJlbnQgMiAwIFIKPj4KZW5kb2JqCnhyZWYKMCA1CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAxNSAwMDAwMCBuIAowMDAwMDAwMDU0IDAwMDAwIG4gCjAwMDAwMDAxMTMgMDAwMDAgbiAKMDAwMDAwMDE2MiAwMDAwMCBuIAp0cmFpbGVyCjw8Ci9TaXplIDUKL1Jvb3QgMyAwIFIKL0luZm8gMSAwIFIKPj4Kc3RhcnR4cmVmCjI1NgolJUVPRgo=','base64'),Buffer.from('\n% distinct till receipt\n')] )}}});assert(bonUpload.ok(),await bonUpload.text());const bon=(await bonUpload.json()).id;
 await request('patch','/api/receipts/'+bon,{kind:'Kassenzettel',supplier:'Baumarkt',assignment_type:'Eigenleistung',category:'Eigenleistungen / Material',invoice_number:'BON-50',document_date:'2026-12-03',gross_amount:50},headers);
 await page.goto(base+'/p/'+owner+'/belege/'+bon);await expect(form.getByRole('button',{name:'Kassenzettel buchen',exact:true})).toBeVisible();await expect(form.getByRole('button',{name:'Mehr',exact:true})).toHaveCount(0);await expect(form.getByRole('textbox',{name:'Zahlungsziel (optional)'})).toHaveCount(0);await expect(form.getByRole('textbox',{name:'Finanzierungsquelle'})).toHaveValue(/^Eigenkapital · Baukonto/);
 await activate(form.getByRole('button',{name:'Kassenzettel buchen',exact:true}));await confirm(true);await expect(page.getByLabel('Status: Bezahlt')).toBeVisible();await expect(pay).toHaveCount(0);const bonState=await request('get','/api/receipts/'+bon,undefined,headers);assert.equal(Number(bonState.paid_amount),50);const finalFinance=await request('get','/api/financing',undefined,headers);assert.equal(finalFinance.payments.filter(x=>x.receipt_id===bon).length,1);assert.equal(finalFinance.equity.find(x=>x.id===big).balance.available,925);
 assert.deepEqual(errors,[]);

 console.log('PASS compact review, cancelled booking, booking without payment, PDF beside payment, unchanged partial amount across accounts, capacity guard, cancelled payment, one payment and safe save-and-continue.');
}catch(e){await page.screenshot({path:'/tmp/phb-receipt-compact-debug.png'});throw e;}finally{await browser.close();}})().catch(e=>{console.error(e);process.exit(1)});
