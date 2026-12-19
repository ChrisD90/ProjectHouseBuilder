// Native "Kredite & Eigenkapital": every booking path through the UI, checked against the API.
const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const { skipProjectTour } = require("./browser_helpers.cjs");
const assert=require('node:assert/strict');
const base=process.env.PHB_TEST_URL;
if(!base)throw Error('Use dev/ui_browser_smoke.py.');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000},acceptDownloads:true}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const owner=(await(await page.request.post(base+'/api/projects',{data:{title:'Finanzierungsabläufe'}})).json()).project.id;
  await skipProjectTour(page.request,base,owner);
  const headers={'X-PHB-Project':String(owner)};
  async function api(method,path,data){const r=await page.request[method](base+path,{headers,data});assert(r.ok(),await r.text());return r.json();}
  async function receipt(number,gross){
   const upload=await page.request.post(base+'/api/receipts',{headers,multipart:{analysis_mode:'none',file:{name:number+'.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n'+number)}}});
   assert(upload.ok(),await upload.text());const id=(await upload.json()).id;
   await api('patch','/api/receipts/'+id,{supplier:'Firma '+number,invoice_number:number,document_date:'2026-11-03',gross_amount:gross,assignment_type:'Eigenleistung',book_now:true});
   return id;
  }
  const loan=(await api('post','/api/financing/loans',{name:'Baukredit',principal:1000,interest_rate:3,monthly_payment:10})).id;
  const first=await receipt('R-1',300),second=await receipt('R-2',200),third=await receipt('R-3',50);
  await page.goto(base+'/p/'+owner+'/finanzierung');
  const confirm=page.getByRole('dialog',{name:'Bitte bestätigen'});

  // Equity account: create, edit, delete.
  await page.getByRole('button',{name:'Eigenkapital hinzufügen',exact:true}).click();
  let equity=page.getByRole('dialog',{name:'Eigenkapitalkonto'});
  await equity.getByRole('textbox',{name:'Bezeichnung'}).fill('Sparkonto');
  await equity.getByRole('textbox',{name:'Startbestand (€)'}).fill('800');
  await equity.getByRole('button',{name:'Konto speichern',exact:true}).click();await expect(equity).toBeHidden();
  const card=page.getByLabel('Eigenkapital Sparkonto',{exact:true});await expect(card).toContainText('800,00');
  let state=await api('get','/api/financing');const equityId=state.equity[0].id;assert.equal(state.equity[0].opening_balance,800);
  await card.getByRole('button',{name:'Verwalten',exact:true}).click();
  await equity.getByRole('textbox',{name:'Sicherheitsreserve (€)'}).fill('100');
  await equity.getByRole('button',{name:'Konto speichern',exact:true}).click();await expect(equity).toBeHidden();
  await expect(card).toContainText('Reserve 100,00');
  await page.getByRole('button',{name:'Eigenkapital hinzufügen',exact:true}).click();
  await equity.getByRole('textbox',{name:'Bezeichnung'}).fill('Löschkonto');await equity.getByRole('textbox',{name:'Startbestand (€)'}).fill('1');
  await equity.getByRole('button',{name:'Konto speichern',exact:true}).click();
  await page.getByLabel('Eigenkapital Löschkonto',{exact:true}).getByRole('button',{name:'Verwalten'}).click();
  await equity.getByRole('button',{name:'Konto löschen',exact:true}).click();await confirm.getByRole('button',{name:'Bestätigen'}).click();
  await expect(page.getByLabel('Eigenkapital Löschkonto',{exact:true})).toHaveCount(0);
  assert.equal((await api('get','/api/financing')).equity.length,1);

  // Manual bookings: an already received payout from the chooser, then a repayment.
  await page.getByRole('button',{name:'+ Kredit nutzen',exact:true}).click();
  await page.getByRole('dialog',{name:'Kredit nutzen'}).getByRole('button',{name:'Bereits erhaltene Auszahlung nachtragen'}).click();
  const bookings=page.getByRole('form',{name:'Geldbewegung nachtragen'});await expect(bookings).toBeVisible();
  await expect(bookings.getByRole('textbox',{name:'Quelle'})).toHaveValue('Baukredit');
  await bookings.getByRole('textbox',{name:'Betrag (€)'}).fill('150');
  await bookings.getByRole('button',{name:'Geldbewegung speichern'}).click();
  await expect(page.getByRole('region',{name:'Kreditverlauf'})).toContainText('Auszahlung nachgetragen · 150,00');
  await bookings.getByRole('textbox',{name:'Vorgang'}).click();await page.getByRole('option',{name:'Tilgung',exact:true}).click();
  await bookings.getByRole('textbox',{name:'Betrag (€)'}).fill('20');await bookings.getByRole('button',{name:'Geldbewegung speichern'}).click();
  const booked=page.getByLabel('Gebuchte Kontobewegungen');await expect(booked).toContainText('Tilgung · 20,00');
  state=await api('get','/api/financing');assert.equal(state.loans[0].balance.drawn,150);
  assert.deepEqual(state.events.map(e=>[e.kind,e.amount]).sort(),[['loan_drawdown',150],['loan_repayment',20]]);
  await booked.getByRole('button',{name:'Buchung stornieren'}).click();await confirm.getByRole('button',{name:'Bestätigen'}).click();
  await expect(booked).not.toContainText('Tilgung');
  assert.equal((await api('get','/api/financing')).events.length,1);

  // Use paid-out money to pay an invoice.
  await page.getByLabel('Kredit Baukredit',{exact:true}).getByRole('button',{name:'Kredit nutzen'}).click();
  await page.getByRole('dialog',{name:'Kredit nutzen'}).getByRole('button',{name:/Ausgezahltes Geld verwenden/}).click();
  const usage=page.getByRole('dialog',{name:'Kredit verwenden'});
  await usage.getByRole('textbox',{name:'Rechnung'}).click();await page.getByRole('option',{name:/R-3/}).click();
  await expect(usage.getByRole('textbox',{name:'Betrag (€)'})).toHaveValue('50');
  await usage.getByRole('button',{name:'Verwendung buchen'}).click();await expect(usage).toBeHidden();
  state=await api('get','/api/financing');
  assert.equal(state.loans[0].balance.unallocated_drawn,100);assert.equal(state.receipts.find(r=>r.id===third).open,0);

  // Bank drawdown: draft, review positions, submit, bank rejects.
  const openSetup=async()=>{
   await page.getByRole('button',{name:'+ Kredit nutzen',exact:true}).click();
   await page.getByRole('dialog',{name:'Kredit nutzen'}).getByRole('button',{name:/Geld abrufen/}).click();
   return page.getByRole('dialog',{name:'Mittelabruf vorbereiten'});
  };
  let setup=await openSetup();
  await expect(setup.getByRole('status',{name:'Abrufvorlage'})).toContainText('Keine Abrufvorlage hinterlegt');
  await setup.getByRole('checkbox',{name:/Firma R-1/}).check();
  await expect(setup.getByLabel('Ausgewählte Summe')).toHaveText('300,00 € ausgewählt');
  await setup.getByRole('button',{name:'PDF-Vorschau erstellen'}).click();
  let review=page.getByRole('dialog',{name:/^Mittelabruf #\d+ prüfen$/});await expect(review).toBeVisible();
  await expect(review).toContainText('keine PDF-Abrufvorlage hinterlegt');
  await review.getByLabel('Position 1').getByRole('textbox',{name:'Lieferant'}).fill('Firma R-1 korrigiert');
  await review.getByRole('button',{name:'Vorschau aktualisieren'}).click();
  await expect(review.getByRole('status',{name:'Vorschaustatus'})).toHaveText('Vorschau und Positionen wurden aktualisiert.');
  let drawdowns=(await api('get','/api/financing/drawdowns')).drawdowns;
  const draftDetail=await api('get','/api/financing/drawdowns/'+drawdowns[0].id);assert.equal(draftDetail.status,'Entwurf');assert.equal(draftDetail.positions[0].supplier,'Firma R-1 korrigiert');
  const download=page.waitForEvent('download');
  await review.getByRole('button',{name:'Bei Bank einreichen & ZIP laden'}).click();
  assert.match((await download).suggestedFilename(),/^Mittelabruf_.*\.zip$/);
  await expect(review).toBeHidden();
  const rejected=page.locator('[data-credit-activity="drawdown:'+drawdowns[0].id+'"]');await expect(rejected).toContainText('Eingereicht');
  await rejected.getByRole('button',{name:'Bank abgelehnt'}).click();
  await confirm.getByRole('textbox').fill('Unterlagen fehlen');await confirm.getByRole('button',{name:'Bestätigen'}).click();
  await expect(rejected).toContainText('Abgelehnt');await expect(rejected).toContainText('Unterlagen fehlen');
  state=await api('get','/api/financing');assert.equal(state.loans[0].balance.drawn,150,'A rejected drawdown books nothing');

  // Second drawdown: two receipts, partial payout with explicit receipt shares, then undo.
  setup=await openSetup();
  await setup.getByRole('checkbox',{name:/Firma R-1/}).check();await setup.getByRole('checkbox',{name:/Firma R-2/}).check();
  await setup.getByRole('button',{name:'PDF-Vorschau erstellen'}).click();
  review=page.getByRole('dialog',{name:/^Mittelabruf #\d+ prüfen$/});
  await review.getByRole('button',{name:'Bei Bank einreichen & ZIP laden'}).click();await expect(review).toBeHidden();
  drawdowns=(await api('get','/api/financing/drawdowns')).drawdowns;const partialId=drawdowns.find(d=>d.status==='Eingereicht').id;
  const partial=page.locator('[data-credit-activity="drawdown:'+partialId+'"]');
  await partial.getByRole('button',{name:'Auszahlung eingegangen'}).click();
  const payout=page.getByRole('dialog',{name:'Auszahlung eingegangen'});
  await payout.getByRole('textbox',{name:/Tatsächlich ausgezahlter Betrag/}).fill('350');
  const shares=payout.getByRole('textbox',{name:/Davon für Rechnung/});await expect(shares).toHaveCount(2);
  await expect(shares.nth(0)).toHaveValue('300');await expect(shares.nth(1)).toHaveValue('50');
  await shares.nth(0).fill('250');await expect(payout.getByRole('alert')).toContainText('genau');
  await expect(payout.getByRole('button',{name:'Auszahlung buchen'})).toBeDisabled();
  await shares.nth(1).fill('100');await expect(payout.getByRole('alert')).toHaveCount(0);
  await payout.getByRole('button',{name:'Auszahlung buchen'}).click();await expect(payout).toBeHidden();
  await expect(partial).toContainText('Teilweise ausgezahlt');await expect(partial).toContainText('offen 150,00');
  state=await api('get','/api/financing');assert.equal(state.loans[0].balance.drawn,500);
  await partial.getByRole('button',{name:'Auszahlung zurücknehmen'}).click();await confirm.getByRole('button',{name:'Bestätigen'}).click();
  await expect(partial).toContainText('Zurückgenommen');
  state=await api('get','/api/financing');assert.equal(state.loans[0].balance.drawn,150,'Undo restores the loan balance');

  // Loan documents and payout profile.
  await page.getByLabel('Kredit Baukredit',{exact:true}).getByRole('button',{name:'Kredit verwalten'}).click();
  const loanDialog=page.getByRole('dialog',{name:'Kredit bearbeiten und ergänzen'});await expect(page).toHaveURL(new RegExp('loan_id='+loan));
  await loanDialog.getByRole('button',{name:'Wiederkehrende Angaben für Auszahlungen hinterlegen'}).click();
  await loanDialog.getByRole('textbox',{name:'Darlehensnehmer'}).fill('Erika Muster');
  await loanDialog.getByRole('button',{name:'Auszahlungsvorlage speichern'}).click();
  await expect(loanDialog.getByText('Vorlage gespeichert.')).toBeVisible();
  assert.equal((await api('get','/api/financing')).loans[0].drawdown_profile.borrower_names,'Erika Muster');
  await loanDialog.getByRole('button',{name:'+ Dokument an Kredit anhängen'}).click();
  await loanDialog.locator('input[type=file]').last().setInputFiles({name:'Vertrag.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\nVertrag')});
  await loanDialog.getByRole('button',{name:'An Kredit anhängen',exact:true}).click();
  await expect(loanDialog.getByRole('link',{name:'Vertrag.pdf'})).toHaveAttribute('href',new RegExp('project_id='+owner));
  await loanDialog.getByRole('button',{name:'Dokument Vertrag.pdf entfernen'}).click();await confirm.getByRole('button',{name:'Bestätigen'}).click();
  await expect(loanDialog.getByText('Noch keine Dokumente hinterlegt.')).toBeVisible();
  await loanDialog.getByRole('button',{name:'Schließen',exact:true}).click();await expect(loanDialog).toBeHidden();
  await expect(page).not.toHaveURL(/loan_id=/);
  // A drawdown is prefilled with the saved profile.
  setup=await openSetup();await expect(setup.getByRole('textbox',{name:'Darlehensnehmer'})).toHaveValue('Erika Muster');
  await setup.getByRole('button',{name:'Schließen',exact:true}).click();
  // A saved draft resumes from the history; update and submit are two writes in one dialog.
  const resumed=await api('post','/api/financing/drawdowns/drafts',{loan_id:loan,receipt_ids:[second],requested_date:'2026-11-20'});
  await page.reload();
  await page.locator('[data-credit-activity="drawdown:'+resumed.id+'"]').getByRole('button',{name:'Weiter bearbeiten'}).click();
  review=page.getByRole('dialog',{name:'Mittelabruf #'+resumed.id+' prüfen'});
  await review.getByLabel('Position 1').getByRole('textbox',{name:'Rechnungsnummer'}).fill('R-2a');
  await review.getByRole('button',{name:'Vorschau aktualisieren'}).click();
  await expect(review.getByRole('status',{name:'Vorschaustatus'})).toHaveText('Vorschau und Positionen wurden aktualisiert.');
  const resumedDownload=page.waitForEvent('download');
  await review.getByRole('button',{name:'Bei Bank einreichen & ZIP laden'}).click();await resumedDownload;await expect(review).toBeHidden();
  await expect(page.locator('[data-credit-activity="drawdown:'+resumed.id+'"]')).toContainText('Eingereicht');
  assert.equal((await api('get','/api/financing/drawdowns/'+resumed.id)).positions[0].invoice_number,'R-2a');
  // An AI review link fills only empty contract fields unless overwriting was chosen.
  await page.route('**/api/import-jobs/9001/loan-review',route=>route.fulfill({json:{loan_id:loan,values:{},overwrite:false,reviewed:false,
   fields:{bank:'KI-Bank',principal:9999,reference:null},warnings:['Zinssatz bitte prüfen']}}));
  await page.goto(base+'/p/'+owner+'/finanzierung?loan_scan=9001');
  const scan=page.getByRole('dialog',{name:'Kredit bearbeiten und ergänzen'});
  await expect(scan.getByRole('status',{name:'Analysestatus'})).toContainText('1 Vertragsfelder ergänzt, 1 bestehende Angaben beibehalten');
  await expect(scan.getByText('Zinssatz bitte prüfen')).toBeVisible();
  await expect(scan.getByRole('textbox',{name:'Bank'})).toHaveValue('KI-Bank');
  await expect(scan.getByRole('textbox',{name:'Darlehensrahmen (€)'})).toHaveValue('1.000');
  await expect(page).toHaveURL(/loan_scan=9001/);
  await scan.getByRole('button',{name:'Schließen',exact:true}).click();
  await confirm.getByRole('button',{name:'Bestätigen'}).click();await expect(scan).toBeHidden();
  await expect(page).not.toHaveURL(/loan_scan/);
  assert.equal((await api('get','/api/financing')).loans[0].bank,'','An unsaved review changes nothing');
  assert.deepEqual(errors,[]);
  console.log('PASS native financing: equity CRUD, manual payout/repayment and reversal, invoice payment, drawdown draft/review/submit/reject, partial payout shares and undo, loan profile and documents, resumed draft, AI review link.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
