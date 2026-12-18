'use strict';
/* Dedicated, independent offers screen. Neither drafts nor listed quotes affect costs. */
(() => {
  const $ = id => document.getElementById(id);
  const icon = name => `<svg class="phb-icon" aria-hidden="true" focusable="false"><use href="/static/icons/ui-icons.svg#${name}"></use></svg>`;
  if (!$('offerImportForm') || !$('offerList')) return;
  const offerPageId=Number(document.body.dataset.offerPage)||0;
  function goOfferPage(id){
    const address=new URL(location.href);address.searchParams.delete('offer_id');history.replaceState(history.state,'',address);
    const path='/angebote/'+Number(id);if(window.PHBEmbed)window.parent.PHBReactBridge.navigate(path);else location.assign(window.PHBProject?.url(path)||path);
  }
  function backToOffers(){if(window.PHBEmbed)window.parent.PHBReactBridge.navigate('/angebote');else location.assign(window.PHBProject?.url('/angebote')||'/angebote');}
  let offers = [], categories = [], budgets = [], contractors = [], versionDrafts = [];
  let reviewRecoveries=[];
  const sortKey='phb-offers-sort:'+(window.PHBProject?.id||new URLSearchParams(location.search).get('project_id')||'default');
  const sortOptions=[['default','Gewerk & Status'],['az','A–Z'],['za','Z–A'],['newest','Neueste zuerst'],['oldest','Älteste zuerst'],['amount-desc','Höchster Betrag'],['amount-asc','Niedrigster Betrag'],['status','Status']];
  const sortLabel=document.createElement('label');sortLabel.className='offers-filter offers-sort';sortLabel.textContent='Sortierung';
  const sortSelect=document.createElement('select');sortSelect.id='offerSort';sortSelect.setAttribute('aria-label','Sortierung');
  sortSelect.innerHTML=sortOptions.map(([value,label])=>`<option value="${value}">${label}</option>`).join('');
  sortLabel.append(sortSelect);
  const filterLabel=$('offerCategoryFilter').closest('label'),filters=document.createElement('div');filters.className='offers-list-filters';
  filterLabel.before(filters);filters.append(filterLabel,sortLabel);
  const listHeader=filters.closest('.panelbar');listHeader.classList.add('offers-list-header');listHeader.querySelector('p')?.remove();listHeader.append(filters);
  window.PHBUI?.decorateSelect($('offerCategoryFilter'),'filter');
  window.PHBUI?.decorateSelect(sortSelect,'sort');
  try{const saved=localStorage.getItem(sortKey);if(sortOptions.some(([value])=>value===saved))sortSelect.value=saved;}catch{}
  function compareOffers(a,b){
    const text=(x,y)=>String(x||'').localeCompare(String(y||''),'de',{numeric:true,sensitivity:'base'});
    const name=text(a.vendor,b.vendor)||text(a.number,b.number);
    const status={Angebot:0,Angenommen:1,Beauftragt:1,Abgelehnt:2};
    const amount=(x,y,descending)=>{
      const first=x.agreed_gross??x.gross,second=y.agreed_gross??y.gross;
      if(first==null)return second==null?0:1;if(second==null)return -1;
      return (Number(first)-Number(second))*(descending?-1:1);
    };
    switch(sortSelect.value){
      case 'az':return name||a.id-b.id;
      case 'za':return -name||a.id-b.id;
      case 'newest':return b.id-a.id;
      case 'oldest':return a.id-b.id;
      case 'amount-desc':return amount(a,b,true)||name||a.id-b.id;
      case 'amount-asc':return amount(a,b,false)||name||a.id-b.id;
      case 'status':return (status[a.status]??9)-(status[b.status]??9)||name||a.id-b.id;
      default:return text(a.category,b.category)||(status[a.status]??9)-(status[b.status]??9)||amount(a,b,false)||a.id-b.id;
    }
  }
  sortSelect.onchange=()=>{try{localStorage.setItem(sortKey,sortSelect.value);}catch{}refreshUI();};
  let offerPaymentTotals=null;
  let offerSumMode=false;
  const offerSumIds=new Set();
  function updateOfferSelection() {
    const summary=window.PHBOfferSelection.summarize(offers,offerSumIds);
    $('toggleOfferSum').disabled=!offers.some(window.PHBOfferSelection.eligible);
    $('toggleOfferSum').setAttribute('aria-pressed',String(offerSumMode));
    $('offerSelectionSummary').hidden=!offerSumMode;
    $('offerSelectionTotal').textContent=summary.count+' '+(summary.count===1?'Angebot':'Angebote')+' · '+fmt(summary.selected)+' brutto';
    $('offerSelectionProjected').textContent='Gesamt bei Annahme: '+fmt(summary.projected);
    const filter=$('offerCategoryFilter').value;
    const hidden=offers.filter(o=>offerSumIds.has(Number(o.id))&&filter&&o.category!==filter).length;
    const notes=['Unverbindliche Berechnung – Angebotsstatus bleiben unverändert.'];
    if(hidden)notes.push(hidden+(hidden===1?' ausgewähltes Angebot':' ausgewählte Angebote')+' außerhalb des Filters.');
    if(summary.missingProjected||summary.missingSelected)notes.push('Fehlende Beträge: '+Math.max(summary.missingProjected,summary.missingSelected)+' – die Summen sind unvollständig.');
    $('offerSelectionNote').textContent=notes.join(' ');
    $('offerSelectionSummary').classList.toggle('has-missing-amount',!!(summary.missingProjected||summary.missingSelected));
    document.querySelectorAll('[data-offer-sum]').forEach(input=>{
      input.checked=offerSumIds.has(Number(input.dataset.offerSum));
      input.closest('[data-offer-card]').classList.toggle('offer-sum-selected',input.checked);
    });
  }
  function setOfferSumMode(enabled) {
    offerSumMode=enabled;
    if(!enabled)offerSumIds.clear();
    refreshUI();
  }
  $('toggleOfferSum').onclick=()=>setOfferSumMode(!offerSumMode);
  $('closeOfferSum').onclick=()=>setOfferSumMode(false);
  document.addEventListener('change',event=>{
    const input=event.target.closest('[data-offer-sum]');
    if(!input||!offerSumMode)return;
    const id=Number(input.dataset.offerSum);
    if(input.checked)offerSumIds.add(id);else offerSumIds.delete(id);
    updateOfferSelection();
  });
  let comparingOffers = false;
  let offerUploading = false;
  let currentPreviewDocument=null;
  const extraOfferTools=document.createElement('button');extraOfferTools.type='button';extraOfferTools.className='mini';extraOfferTools.textContent='Positionen';extraOfferTools.id='offerExtraTools';$('offerEditDialog').querySelector('.offer-editor-actions')?.prepend(extraOfferTools);

  function showOfferPreview(docId){
    const pane=$('offerPdfPane'),frame=$('offerPdfFrame');
    if(!docId){pane.hidden=true;frame.removeAttribute('src');currentPreviewDocument=null;return;}
    const base=window.PHBProject?.url('/api/documents/'+Number(docId)+'/preview')||'/api/documents/'+Number(docId)+'/preview',url=window.PHBPDF?.fitWidth(base)||base;
    pane.hidden=false;
    if(currentPreviewDocument!==Number(docId)){frame.src=url;currentPreviewDocument=Number(docId);}
    $('offerPdfDownload').href='/api/documents/'+Number(docId)+'/download';
  }
  function previewOfferCard(target){
    const version=target.closest('[data-version-card]');
    if(version){
      const [id,v]=version.dataset.versionCard.split(':').map(Number);
      const item=versionDrafts.find(x=>Number(x.offer_id)===id&&Number(x.version)===v);
      return showOfferPreview(item?.document_id);
    }
    const card=target.closest('[data-offer-card]');
    if(card)showOfferPreview(offers.find(x=>Number(x.id)===Number(card.dataset.offerCard))?.document_id);
  }
  $('offerDrafts').addEventListener('focusin',e=>previewOfferCard(e.target),true);
  $('offerDrafts').addEventListener('click',e=>previewOfferCard(e.target),true);

  const acceptDialog=$('offerAcceptanceDialog');
  let acceptingOfferId=null,acceptanceBusy=false;
  const acceptFlow=PHBFlow.manage({
    dialog:'offerAcceptanceDialog',forms:['offerAcceptanceForm'],
    dismiss:['cancelOfferAcceptance','offerAcceptanceBack'],
    isBusy:()=>acceptanceBusy,
    onClose:()=>{acceptingOfferId=null;}
  });
  function acceptanceMode(){
    const confirmed=$('offerAcceptanceForm').elements.namedItem('mode').value==='confirmation';
    $('offerAcceptanceUpload').hidden=!confirmed;
    $('offerAcceptanceFile').required=confirmed;
    $('offerAcceptanceGross').required=confirmed;
  }
  $('offerAcceptanceForm').querySelectorAll('[name="mode"]').forEach(input=>
    input.addEventListener('change',acceptanceMode));
  function openOfferAcceptance(id){
    const offer=offers.find(o=>o.id===id);
    if(!offer||offer.status!=='Angebot')return;
    acceptingOfferId=id;
    $('offerAcceptanceForm').reset();
    $('offerAcceptanceSummary').textContent=offer.vendor+' · Angebot '+(offer.number||'#'+offer.id)+
      ' · Bruttosumme: '+fmt(offer.gross);
    $('offerAcceptanceGross').value=PHBUI.currency.format(offer.gross);
    $('offerAcceptanceError').textContent='';
    acceptanceMode();
    acceptFlow.open();
  }
  const closeOfferAcceptance=()=>{
    if(acceptanceBusy)return;
    acceptDialog.close();acceptingOfferId=null;
  };
  $('cancelOfferAcceptance').onclick=closeOfferAcceptance;
  $('offerAcceptanceBack').onclick=closeOfferAcceptance;
  acceptDialog.addEventListener('cancel',e=>{if(acceptanceBusy)e.preventDefault();});
  $('offerAcceptanceForm').onsubmit=async e=>{
    e.preventDefault();if(!acceptingOfferId||acceptanceBusy)return;
    const id=acceptingOfferId;
    const form=e.currentTarget;
    const confirmation=form.elements.namedItem('mode').value==='confirmation';
    if(confirmation&&!$('offerAcceptanceFile').files.length){
      $('offerAcceptanceError').textContent='Bitte eine PDF-Auftragsbestätigung auswählen.';return;
    }
    if(!await PHBUI.confirm(confirmation?
      'Auftragsbestätigung und endgültigen Auftragswert verbindlich festschreiben?':
      'Dieses Angebot mit seiner ursprünglichen Bruttosumme unverändert verbindlich annehmen?'))return;
    const data=new FormData();
    data.set('mode',confirmation?'confirmation':'offer');data.set('confirm','true');
    if(confirmation){
      const agreed=PHBUI.currency.parse($('offerAcceptanceGross').value);
      if(!Number.isFinite(agreed)||agreed<=0){
        $('offerAcceptanceError').textContent='Bitte einen gültigen positiven Bruttowert eingeben.';return;
      }
      data.set('agreed_gross',String(agreed));
      data.set('confirmation',$('offerAcceptanceFile').files[0]);
    }
    acceptanceBusy=true;$('offerAcceptanceSubmit').disabled=true;
    $('offerAcceptanceError').textContent='Auftrag wird festgeschrieben und die Kosten aktualisiert …';
    try{
      const response=await request(offerUrl(id)+'/accept',{method:'POST',formData:data});
      acceptDialog.close();acceptingOfferId=null;
      await reload();
      await PHBUI.alert('Auftrag verbindlich übernommen. Finaler Auftragswert: '+fmt(response.offer.agreed_gross));
    }catch(error){$('offerAcceptanceError').textContent=error.message;}
    finally{acceptanceBusy=false;$('offerAcceptanceSubmit').disabled=false;}
  };
  const editDialog=$('offerEditDialog');
  let editingOfferId=null,offerEditBusy=false,editMetadataBaseline='';
  let offerEditRecovery=null,offerManualRecovery=null,offerPositionsRecovery=null;
  const editFlow=PHBFlow.manage({
    routeParams:offerPageId?[]:['offer_id'],
    inline:Boolean(offerPageId),onCancel:()=>{offerEditRecovery?.discardOwn();if(offerPageId)backToOffers();},
    dialog:'offerEditDialog',forms:['offerEditForm','offerEditExtras'],
    dismiss:['closeOfferEdit'],
    isBusy:()=>offerEditBusy,
    onClose:()=>{
      $('offerEditPdfFrame').removeAttribute('src');
      editingOfferId=null;
    }
  });
  const detailsDialog=$('offerDetailsDialog');
  const detailsFlow=PHBFlow.manage({
    routeParams:['offer_id'],
    dialog:'offerDetailsDialog',forms:['offerDetailsContent'],
    dismiss:['closeOfferDetails']
  });
  const invoicesFlow=PHBFlow.manage({
    dialog:'offerInvoicesDialog',forms:['offerInvoicesContent'],
    dismiss:['closeOfferInvoices']
  });
  function openOfferEdit(id){
    if(!offerPageId){goOfferPage(id);return;}
    const offer=offers.find(o=>o.id===id);
    if(!offer)return;
    offerEditRecovery?.dispose();offerEditRecovery=null;
    editingOfferId=id;
    const photoHost=document.querySelector('#offerEditDialog .offer-editor-actions');if(photoHost){photoHost.dataset.photoType='offer';photoHost.dataset.photoId=String(id);}
    $('offerEditTitle').textContent='Angebot '+(offer.number||'#'+offer.id)+' bearbeiten';
    $('offerEditFields').innerHTML=editFields(offer);
    PHBUI.currency.bind($('offerEditForm'));updateOfferAmountHint($('offerEditForm'));
    updateDocumentsCount(offer);
    renderEditorExtras(offer);
    $('offerEditForm').dataset.offerAmountSource='gross';
    $('offerEditError').textContent='';
    $('reverseOfferAcceptance').hidden=!['Angenommen','Beauftragt'].includes(offer.status);

    const pane=$('offerEditPdfPane'),frame=$('offerEditPdfFrame');
    pane.hidden=!offer.document_id;
    if(offer.document_id){
      const base=window.PHBProject?.url('/api/documents/'+offer.document_id+'/preview')||'/api/documents/'+offer.document_id+'/preview';frame.src=window.PHBPDF?.fitWidth(base)||base;
      $('offerEditPdfDownload').href='/api/documents/'+offer.document_id+'/preview';
    }else frame.removeAttribute('src');
    editFlow.open();
    if($('offerPageStatus'))$('offerPageStatus').hidden=true;
    editMetadataBaseline=PHBFlow.signature($('offerEditForm'));
    offerEditRecovery=window.PHBState?.bind($('offerEditForm'),'offer:'+id+':'+(offer.created_at||offer.document_id||offer.filename)+':metadata');
  }
  $('reverseOfferAcceptance').onclick=async()=>{
    if(!editingOfferId||offerEditBusy)return;
    if(editFlow.dirty()){await PHBUI.alert('Bitte Änderungen zuerst speichern oder verwerfen und das Angebot erneut bearbeiten.');return;}
    if(!await PHBUI.confirm('Annahme zurücknehmen? Der Auftrag wird aus der Kostenplanung entfernt. Original und Rücknahmehistorie bleiben erhalten. Zugeordnete Rechnungen oder Zahlungen verhindern die Rücknahme. Dies ersetzt keine rechtliche Vertragskündigung.'))return;
    offerEditBusy=true;
    const controls=[...editDialog.querySelectorAll('button,input,select,textarea')],disabled=controls.map(x=>x.disabled);controls.forEach(x=>x.disabled=true);
    try{const reversedID=editingOfferId;await request('/api/offers/'+reversedID+'/reverse-acceptance',{method:'POST',data:{confirm:true}});if(!offerPageId)editFlow.finish();await reload();if(offerPageId)openOfferEdit(reversedID);else if(detailsDialog.open)openOfferDetails(reversedID);}
    catch(error){$('offerEditError').textContent=error.message;}
    finally{offerEditBusy=false;controls.forEach((x,i)=>x.disabled=disabled[i]);}
  };
  let positionsOffer=null,positionsBusy=false;
  const positionsFlow=PHBFlow.manage({dialog:'offerPositionsDialog',forms:['offerPositionsForm'],dismiss:['closeOfferPositions'],isBusy:()=>positionsBusy});
  extraOfferTools.onclick=async()=>{
    if(offerEditBusy||!editingOfferId)return;
    if(editFlow.dirty()){await PHBUI.alert('Bitte deine Angebotsangaben zuerst speichern oder verwerfen, bevor du Positionen bearbeitest.');return;}
    const o=offers.find(row=>row.id===editingOfferId);if(!o)return;
    offerPositionsRecovery?.dispose();offerPositionsRecovery=null;
    positionsOffer=o;
    const form=$('offerPositionsForm'),rate=offerTaxRate(o);
    $('offerPositionsTitle').textContent='Positionen · '+o.vendor;
    form.innerHTML=`<div class="offer-position-totals offer-wide">
      <label>Umsatzsteuersatz<select name="position_tax" data-position-tax>${[19,7,0,'manual'].map(v=>`<option value="${v}" ${v===rate?'selected':''}>${v==='manual'?'Manuell / gemischt':v===0?'0 % / keine Umsatzsteuer':v+' %'}</option>`).join('')}</select></label>
      <label>Netto (€)<input name="net" inputmode="decimal" readonly aria-label="Positionssumme netto"></label>
      <label>Umsatzsteuer (€)<input name="vat" inputmode="decimal" value="${o.vat==null?'':esc(o.vat)}" aria-label="Positionssumme Umsatzsteuer"></label>
      <label>Brutto (€)<input name="gross" inputmode="decimal" readonly aria-label="Positionssumme brutto"></label>
    </div>${o.acceptance?`<p class="offer-wide offer-positions-contract-note">Verbindlicher Auftragswert: ${fmt(o.agreed_gross)}. Dieser bleibt bei Änderungen der Angebotspositionen erhalten.</p>`:''}${positionEditor(o,true)}`;
    PHBUI.currency.bind(form);checkPositions(form);
    if(o.net!=null&&Math.abs(Number(o.net)-Number(PHBUI.currency.parse(form.elements.net.value)))>0.005){
      const note=document.createElement('p');note.className='offer-wide offer-error';note.textContent='Separat korrigierter Gesamtbetrag: '+fmt(o.gross)+'. Speichern übernimmt die hier berechnete Positionssumme als neuen Gesamtbetrag.';form.prepend(note);
    }
    $('offerPositionsError').textContent='';positionsFlow.open();
    offerPositionsRecovery=window.PHBState?.bind(form,'offer:'+o.id+':'+(o.created_at||o.document_id||o.filename)+':positions',{
      read:()=>({position_tax:form.querySelector('[data-position-tax]').value,vat:form.elements.vat.value,
        positions:[...form.querySelectorAll('[data-position-row]')].map(row=>({id:row.dataset.positionId?Number(row.dataset.positionId):undefined,...Object.fromEntries([...row.querySelectorAll('[data-position-field]')].map(field=>[field.dataset.positionField,field.type==='checkbox'?field.checked:field.value]))}))}),
      apply:(value)=>{form.querySelector('[data-position-list]').innerHTML=value.positions.map((row,index)=>positionCard(row,index,false)).join('');form.querySelector('[data-position-tax]').value=value.position_tax;form.elements.vat.value=value.vat;PHBUI.currency.bind(form);checkPositions(form);}
    });
  };
  $('closeOfferPositions').onclick=()=>{if(!positionsBusy)$('offerPositionsDialog').close();};
  let positionImportPreview=null,positionImportBusy=false,importValidationRun=0,importValidationTimer=null,importValidationOK=false;
  const positionImportFlow=PHBFlow.manage({dialog:'offerPositionImportDialog',forms:['offerPositionImportForm','offerPositionImportPreview'],dismiss:['closeOfferPositionImport'],isBusy:()=>positionImportBusy});
  function clearPositionImport(){
    positionImportPreview=null;importValidationRun++;clearTimeout(importValidationTimer);importValidationOK=false;$('offerPositionImportIssues').hidden=true;$('offerImportOnlyProblems').checked=false;$('offerPositionImportPreview').innerHTML='';$('offerPositionImportStatus').textContent='';$('offerPositionImportError').textContent='';$('applyOfferPositionImport').disabled=true;
  }
  $('openOfferPositionImport').onclick=()=>{
    if(positionsBusy||!positionsOffer)return;
    clearPositionImport();$('offerPositionImportForm').reset();positionImportFlow.open();
  };
  $('offerPositionImportForm').elements.file.onchange=clearPositionImport;
  async function runPositionImport(action){
    if(positionImportBusy)return;
    const controls=[...$('offerPositionImportDialog').querySelectorAll('button,input,select')],prior=controls.map(node=>node.disabled);
    positionImportBusy=true;positionImportFlow.setBusy(true);positionsFlow.setBusy(true);editFlow.setBusy(true);controls.forEach(node=>node.disabled=true);$('offerPositionImportError').textContent='';
    try{await action();}catch(error){showPositionImportError(error);}
    finally{positionImportBusy=false;positionImportFlow.setBusy(false);positionsFlow.setBusy(false);editFlow.setBusy(false);controls.forEach((node,i)=>node.disabled=prior[i]);$('applyOfferPositionImport').disabled=!positionImportPreview||!importValidationOK;}
  }
  $('offerPositionImportForm').onsubmit=async event=>{
    event.preventDefault();const file=event.currentTarget.elements.file.files[0];if(!file||!positionsOffer)return;
    await runPositionImport(async()=>{
      clearPositionImport();const current=collectDraft($('offerPositionsForm')).positions;const data=new FormData();data.set('file',file);data.set('positions',JSON.stringify(current));data.set('positions_token',positionsOffer.positions_token);
      $('offerPositionImportStatus').textContent='Datei wird lokal geprüft …';
      const result=await request(offerUrl(positionsOffer.id)+'/positions/import-preview',{method:'POST',formData:data});positionImportPreview={...result,current};
      const labels={new:'Neu',conflict:'Konflikt',identical:'Identisch',duplicate:'Doppelte Nummer',invalid:'Fehler'};
      const conflicts=result.rows.filter(row=>!['new','identical'].includes(row.status)).length;
      $('offerPositionImportStatus').textContent=result.rows.length+' Zeilen · '+conflicts+' Konflikte/Fehler. Bestehende Positionen werden standardmäßig behalten.';
      $('offerPositionImportPreview').innerHTML=`<div class="tablewrap offer-position-import-table"><table><thead><tr><th>Zeile / Status</th><th>Position & Vergleich</th><th>Netto</th><th>Aktion</th><th>Nummer übernehmen als</th></tr></thead><tbody>${result.rows.map((row,index)=>`<tr data-position-import-row="${index}"><td>${row.row}<br><strong class="offer-position-import-state ${row.status}">${labels[row.status]}</strong></td><td><strong>${esc(row.number)} · ${esc(row.description)}</strong><small>${esc(row.message)}</small><small data-import-row-error hidden></small>${row.existing.map(old=>`<small>Vorhanden: ${esc(old.number)} · ${esc(old.description)} · ${fmt(old.net_amount)}</small>`).join('')}</td><td>${row.position?fmt(row.position.net_amount):'–'}</td><td><select name="import-action-${index}" data-position-import-action aria-label="Aktion für Zeile ${row.row}"><option value="pending" ${row.status!=='new'&&row.status!=='identical'?'selected':''}>Bitte entscheiden …</option><option value="skip" ${row.status==='identical'?'selected':''}>Überspringen</option>${!row.errors.length?`<option value="add" ${row.status==='new'?'selected':''}>Hinzufügen</option>${row.targets.length===1?'<option value="replace">Vorhandene ersetzen</option>':''}`:''}</select></td><td><input name="import-number-${index}" data-position-import-number aria-label="Positionsnummer für Zeile ${row.row}" maxlength="30" value="${esc(row.number)}" ${row.errors.length?'disabled':''}></td></tr>`).join('')}</tbody></table></div>`;
      await validatePositionImport();
    });
  };
  function importDecisions(){return [...$('offerPositionImportPreview').querySelectorAll('[data-position-import-row]')].map(row=>({action:row.querySelector('[data-position-import-action]').value,number:row.querySelector('[data-position-import-number]').value}));}
  function showPositionImportError(error){
    importValidationOK=false;$('applyOfferPositionImport').disabled=true;
    $('offerPositionImportError').textContent=error.message;
    if(error.details?.issues)renderImportIssues(error.details.issues);
    $('offerPositionImportError').focus({preventScroll:true});
  }
  function renderImportIssues(issues){
    const grouped=new Map();
    for(const issue of issues){if(!grouped.has(issue.index))grouped.set(issue.index,[]);grouped.get(issue.index).push(issue.message);}
    for(const row of $('offerPositionImportPreview').querySelectorAll('[data-position-import-row]')){
      const messages=grouped.get(Number(row.dataset.positionImportRow))||[],field=row.querySelector('[data-import-row-error]');
      row.dataset.importProblem=String(messages.length>0);field.hidden=!messages.length;field.textContent=[...new Set(messages)].join(' ');
      row.querySelector('[data-position-import-action]').setAttribute('aria-invalid',String(messages.length>0));
      row.hidden=$('offerImportOnlyProblems').checked&&!messages.length;
    }
    const summary=$('offerPositionImportIssues');summary.hidden=!grouped.size;
    summary.innerHTML=grouped.size?`<strong>${grouped.size} Zeile(n) brauchen eine Entscheidung</strong><div class="offer-import-issue-links">${[...grouped.keys()].map(index=>{const row=positionImportPreview.rows[index];return `<button type="button" class="subtle" data-jump-import-row="${index}">Zeile ${row.row} · Pos. ${esc(row.number)}</button>`;}).join('')}</div>`:'';
  }
  async function validatePositionImport(){
    if(!positionImportPreview)return;const run=++importValidationRun;importValidationOK=false;$('applyOfferPositionImport').disabled=true;
    try{
      await request(offerUrl(positionsOffer.id)+'/positions/import-apply',{method:'POST',data:{token:positionImportPreview.token,positions:collectDraft($('offerPositionsForm')).positions,decisions:importDecisions()}});
      if(run!==importValidationRun)return;importValidationOK=true;$('offerPositionImportError').textContent='';renderImportIssues([]);
    }catch(error){if(run!==importValidationRun)return;$('offerPositionImportError').textContent=error.details?.issues?.length?'':error.message;renderImportIssues(error.details?.issues||[]);}
    if(run===importValidationRun)$('applyOfferPositionImport').disabled=positionImportBusy||!importValidationOK;
  }
  function queueImportValidation(){
    if(!positionImportPreview)return;importValidationRun++;importValidationOK=false;$('applyOfferPositionImport').disabled=true;$('offerPositionImportError').textContent='';clearTimeout(importValidationTimer);importValidationTimer=setTimeout(()=>void validatePositionImport(),180);
  }
  $('offerPositionImportPreview').addEventListener('input',queueImportValidation);
  $('offerPositionImportPreview').addEventListener('change',queueImportValidation);
  $('offerImportOnlyProblems').onchange=()=>{
    for(const row of $('offerPositionImportPreview').querySelectorAll('[data-position-import-row]'))row.hidden=$('offerImportOnlyProblems').checked&&row.dataset.importProblem!=='true';
  };
  $('offerPositionImportIssues').onclick=event=>{
    const button=event.target.closest('[data-jump-import-row]');if(!button)return;
    const row=$('offerPositionImportPreview').querySelector('[data-position-import-row="'+button.dataset.jumpImportRow+'"]');if(!row)return;
    row.hidden=false;row.scrollIntoView({block:'center',behavior:'smooth'});row.querySelector('[data-position-import-action]').focus({preventScroll:true});
  };
  $('applyOfferPositionImport').onclick=()=>{
    if(!positionImportPreview||!positionsOffer||!importValidationOK)return;
    void runPositionImport(async()=>{
      const rows=[...$('offerPositionImportPreview').querySelectorAll('[data-position-import-row]')];
      const decisions=rows.map(row=>({action:row.querySelector('[data-position-import-action]').value,number:row.querySelector('[data-position-import-number]').value}));
      const result=await request(offerUrl(positionsOffer.id)+'/positions/import-apply',{method:'POST',data:{token:positionImportPreview.token,positions:collectDraft($('offerPositionsForm')).positions,decisions}});
      const form=$('offerPositionsForm'),list=form.querySelector('[data-position-list]');list.innerHTML=result.positions.map((p,i)=>positionCard(p,i,false)).join('');
      PHBUI.currency.bind(form);checkPositions(form);positionImportFlow.finish();
      $('offerPositionsError').textContent='Import übernommen: '+result.summary.added+' hinzugefügt, '+result.summary.replaced+' ersetzt, '+result.summary.skipped+' übersprungen. Bitte Positionen speichern.';
    });
  };
  function validateLivePositions(form){
    const problems=[],rows=[...form.querySelectorAll('[data-position-row]')];
    rows.forEach((row,index)=>{
      const field=name=>row.querySelector('[data-position-field="'+name+'"]'),messages=[];
      if(!field('description').value.trim())messages.push('Leistungsbeschreibung fehlt.');
      for(const name of ['unit_price','net_amount','optional_amount']){
        const input=field(name),value=PHBUI.currency.parse(input.value),required=name==='net_amount'&&!field('optional').checked;
        const invalid=required&&value===null||value!==null&&(!Number.isFinite(value)||value<0||value>99999999.99||Math.abs(value*100-Math.round(value*100))>1e-6);
        input.setAttribute('aria-invalid',String(Boolean(invalid)));if(invalid)messages.push(name==='net_amount'?'Nettobetrag fehlt oder ist ungültig.':'Positionsbetrag ist ungültig.');
      }
      const quantity=field('quantity').value.trim();if(quantity&&(!/^\d+(?:[.,]\d{1,6})?$/.test(quantity)||!Number.isFinite(readMoney(quantity))||Number(quantity.replace(',','.'))>99999999))messages.push('Menge ist ungültig.');
      row.dataset.positionInvalid=String(messages.length>0);
      let hint=row.querySelector('[data-live-position-error]');if(!hint){hint=document.createElement('p');hint.dataset.livePositionError='';row.querySelector('.offer-position-fields').prepend(hint);}hint.hidden=!messages.length;hint.textContent=messages.join(' ');
      if(messages.length)problems.push({index,number:field('number').value||index+1});
    });
    const hasIncluded=rows.some(row=>!row.querySelector('[data-position-field="optional"]').checked);
    const vat=PHBUI.currency.parse(form.elements.vat.value),gross=PHBUI.currency.parse(form.elements.gross.value),valid=rows.length>0&&hasIncluded&&!problems.length&&Number.isFinite(vat)&&vat>=0&&vat<=99999999.99&&Math.abs(vat*100-Math.round(vat*100))<1e-6&&Number.isFinite(gross)&&gross<=99999999.99;
    const box=$('offerPositionsValidation');box.hidden=valid;
    box.innerHTML=problems.length?`<strong>${problems.length} fehlerhafte Position(en) – Speichern gesperrt</strong><div class="offer-import-issue-links">${problems.map(p=>`<button type="button" class="subtle" data-jump-live-position="${p.index}">Position ${esc(p.number)}</button>`).join('')}</div>`:`<strong>${!rows.length||!hasIncluded?'Mindestens eine nicht optionale Position ist erforderlich.':'Umsatzsteuer oder Gesamtsumme ist ungültig (maximal 99.999.999,99 € und zwei Nachkommastellen).'}</strong>`;
    $('saveOfferPositions').disabled=positionsBusy||!valid;return valid;
  }
  $('offerPositionsValidation').onclick=event=>{
    const button=event.target.closest('[data-jump-live-position]');if(!button)return;
    const row=$('offerPositionsForm').querySelectorAll('[data-position-row]')[Number(button.dataset.jumpLivePosition)];if(!row)return;resetPositionFilters(row.closest('[data-positions-editor]'));row.open=true;row.scrollIntoView({block:'center',behavior:'smooth'});row.querySelector('[aria-invalid="true"],input').focus({preventScroll:true});
  };
  function calculatePositionTotals(form){
    let cents=0,missing=false;
    for(const row of form.querySelectorAll('[data-position-row]')){
      if(row.querySelector('[data-position-field="optional"]').checked)continue;
      const value=PHBUI.currency.parse(row.querySelector('[data-position-field="net_amount"]').value);
      if(!Number.isFinite(value)||value<0)missing=true;else cents+=Math.round(value*100);
    }
    const mode=form.querySelector('[data-position-tax]').value;
    form.elements.vat.readOnly=mode!=='manual';
    form.elements.net.value=missing?'':PHBUI.currency.format(cents/100);
    if(mode!=='manual')form.elements.vat.value=missing?'':PHBUI.currency.format(Math.round(cents*Number(mode)/100)/100);
    const vat=PHBUI.currency.parse(form.elements.vat.value);
    form.elements.gross.value=missing||!Number.isFinite(vat)?'':PHBUI.currency.format((cents+Math.round(vat*100))/100);
  }
  document.addEventListener('input',event=>{
    const form=event.target.closest('#offerPositionsForm');if(!form)return;
    if(event.target.matches('[data-position-search],[data-position-filter]'))return;
    if(event.target.matches('[data-position-field="quantity"],[data-position-field="unit_price"]')){
      const row=event.target.closest('[data-position-row]'),quantity=readMoney(row.querySelector('[data-position-field="quantity"]').value),price=PHBUI.currency.parse(row.querySelector('[data-position-field="unit_price"]').value);
      if(Number.isFinite(quantity)&&quantity!==null&&Number.isFinite(price))row.querySelector(row.querySelector('[data-position-field="optional"]').checked?'[data-position-field="optional_amount"]':'[data-position-field="net_amount"]').value=PHBUI.currency.format(Math.round(quantity*price*100)/100);
    }
    checkPositions(form);
  });
  document.addEventListener('change',event=>{
    const form=event.target.closest('#offerPositionsForm');if(form)checkPositions(form);
  });
  $('offerPositionsForm').onsubmit=async event=>{
    event.preventDefault();if(positionsBusy||!positionsOffer)return;
    const form=event.currentTarget;
    if(!validateLivePositions(form)){$('offerPositionsValidation').focus({preventScroll:true});return;}
    if(!form.reportValidity())return;
    let data;try{data=collectDraft(form);}catch(error){offerPositionsRecovery?.failed();$('offerPositionsError').textContent=error.message;return;}
    if(!data.positions.length||!data.positions.some(p=>!p.optional)){$('offerPositionsError').textContent='Mindestens eine nicht optionale Position ist erforderlich.';return;}
    const controls=[...$('offerPositionsDialog').querySelectorAll('button,input,select,textarea')],prior=controls.map(node=>node.disabled);
    positionsBusy=true;positionsFlow.setBusy(true);editFlow.setBusy(true);controls.forEach(node=>node.disabled=true);$('offerPositionsError').textContent='';
    try{
      offerPositionsRecovery?.saving();
      const response=await request(offerUrl(positionsOffer.id)+'/positions',{method:'PUT',data:{positions:data.positions,tax_rate:form.querySelector('[data-position-tax]').value,vat:data.vat,positions_token:positionsOffer.positions_token}});
      offerPositionsRecovery?.saved();await reload();positionsFlow.finish();
      $('offerEditFields').innerHTML=editFields(response.offer);PHBUI.currency.bind($('offerEditForm'));updateOfferAmountHint($('offerEditForm'));renderEditorExtras(response.offer);
      editMetadataBaseline=PHBFlow.signature($('offerEditForm'));editFlow.snapshot();
      for(const node of [editDialog,$('offerEditForm')])window.PHBRequests?.acknowledge(node,offerUrl(response.offer.id));
    }catch(error){offerPositionsRecovery?.failed();$('offerPositionsError').textContent=error.message;$('offerPositionsError').focus({preventScroll:true});}
    finally{positionsBusy=false;positionsFlow.setBusy(false);editFlow.setBusy(false);controls.forEach((node,i)=>node.disabled=prior[i]);}
  };
  const closeEdit=()=>{
    if(offerEditBusy)return;
    editDialog.close();
    $('offerEditPdfFrame').removeAttribute('src');
    editingOfferId=null;
  };
  $('closeOfferEdit').onclick=closeEdit;
  editDialog.addEventListener('cancel',e=>{if(offerEditBusy)e.preventDefault();});
  $('offerEditForm').onsubmit=async e=>{
    e.preventDefault();if(!editingOfferId||offerEditBusy)return;
    const submit=editDialog.querySelector('button[form=offerEditForm]');
    let payload;try{payload=readForm(e.currentTarget);}catch(error){$('offerEditError').textContent=error.message;return;}
    const controls=[...editDialog.querySelectorAll('button,input,select,textarea')],disabled=controls.map(node=>node.disabled);
    controls.forEach(node=>node.disabled=true);
    offerEditBusy=true;
    submit.disabled=true;
    $('closeOfferEdit').disabled=true;
    try{
      // Corrected totals are saved atomically; detailed OCR positions stay intact.
      const diy=$('offerEditExtras').querySelector('form[data-offer-diy]');
      if(diy)payload.own_work_position_ids=[...diy.querySelectorAll('[data-diy-position]:checked')].map(input=>Number(input.value));
      const savedId=editingOfferId;
      offerEditRecovery?.saving();
      await update(savedId,payload);
      offerEditRecovery?.saved();
      await reload();
      if(offerPageId)openOfferEdit(savedId);
      else{editFlow.finish();$('offerEditPdfFrame').removeAttribute('src');editingOfferId=null;}
      await PHBUI.alert('Angebotsangaben gespeichert.');
    }catch(error){
      offerEditRecovery?.failed();$('offerEditError').textContent=error.message;
    }finally{
      offerEditBusy=false;
      controls.forEach((node,index)=>node.disabled=disabled[index]);
      submit.disabled=false;
      $('closeOfferEdit').disabled=false;
    }
  };
    const workflow=$('offerWorkflowDialog');
    const workflowFlow=PHBFlow.manage({
      routeParams:['offer_draft'],
      dialog:'offerWorkflowDialog',
      forms:['offerImportForm','offerManualForm'],
      dismiss:['closeOfferWorkflow'],steps:['Erfassen','Prüfen'],
      isBusy:()=>offerUploading
    });
  const openWorkflow=(review=false)=>{
    if(offerUploading)return;
    if(!review&&!offerManualRecovery)offerManualRecovery=window.PHBState?.bind($('offerManualForm'),'offer:manual:new');
    workflow.classList.toggle('is-reviewing',Boolean(review));
    $('anotherOffer').hidden=!review;
    if(!workflow.open)workflowFlow.open({step:review?1:0});
    else workflowFlow.stage(review?1:0);
    if(review){
      const section=$('angebote-pruefen');
      requestAnimationFrame(()=>section.scrollIntoView({block:'start'}));
    }else{
      requestAnimationFrame(()=>$('offerImportForm').querySelector('input[type=file]')?.focus({preventScroll:true}));
    }
  };
  $('openOfferWorkflow').onclick=()=>openWorkflow();
  $('openOfferDrafts').onclick=()=>openWorkflow(true);
  $('anotherOffer').onclick=()=>openWorkflow(false);
  $('closeOfferWorkflow').onclick=()=>{if(!offerUploading)workflow.close();};
  workflow.addEventListener('cancel',event=>{if(offerUploading)event.preventDefault();});

  const defaultCompareLabel = 'Ausgewählte Angebote mit KI vergleichen';
  let compareConnected=false;
  document.addEventListener('phb-ai-status',event=>{
    compareConnected=!!event.detail?.sharing;
    updateAICompareSelection();
  });
  function updateAICompareSelection() {
    const choices=$('aiOfferChoices'),button=$('aiCompareOffers');
    if(!choices||!button)return;
    const count=choices.querySelectorAll('input:checked').length;
    const connected=window.PHBAI?.connected?.()??compareConnected;
    button.disabled=comparingOffers||!connected||count<2||count>8;
    button.title=!connected?'Zum Vergleichen bitte zuerst ChatGPT verbinden.':count<2||count>8?'Bitte zwischen 2 und 8 Angebote auswählen.':'Ausgewählte Angebote vergleichen';
    const hint=$('aiCompareConnectionHint');if(hint)hint.hidden=connected;
    button.textContent=comparingOffers?'Vergleich läuft …':defaultCompareLabel;
    button.setAttribute('aria-busy',String(comparingOffers));
    const indicator=$('aiCompareSelectionCount');
    if(indicator)indicator.textContent=count+' ausgewählt · 2 bis 8 erforderlich';
  }
  const fmt = n => n == null ? 'Bitte Betrag prüfen' : ({format:value=>window.PHBDisplay.money(value)}).format(Number(n));
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const option = (value,label,selected) => `<option value="${esc(value)}" ${String(value)===String(selected??'')?'selected':''}>${esc(label)}</option>`;
  const categoryOptions = selected => categories.map(c => option(c,c,selected)).join('');
  const budgetOptions = selected => option('','Keine Zuordnung (zusätzlicher Auftrag)',selected) + budgets.map(b => option(b.id,b.category+' · '+b.title,selected)).join('');
  const companyOptions = (selected,recognized='') => {
    const hint=recognized&&recognized!=='Firma nicht erkannt'
      ? `Erkannt: ${recognized} – Firma auswählen oder anlegen`
      : 'Keine Firma erkannt – Firma auswählen oder anlegen';
    const rows=[option('',hint,selected)];
    rows.push(...[...contractors].sort((a,b)=>a.name.localeCompare(b.name,'de')).map(c=>option(c.id,c.name+(c.trade?' · '+c.trade:''),selected)));
    rows.push(option('__new__','+ Neue Firma in den Stammdaten anlegen …',selected));
    return rows.join('');
  };
  const offerUrl = id => '/api/offers/'+encodeURIComponent(id);
  const budgetLabel = o => budgets.find(b => b.id===o.budget_line_id)?.title || 'Keiner Planposition zugeordnet';
  const stage = o => ({Entwurf:['Noch prüfen','stage-draft'],Angebot:['Zum Vergleich','stage-listed'],Angenommen:['Angenommen','stage-accepted'],Beauftragt:['Angenommen','stage-accepted'],Abgelehnt:['Abgelehnt','stage-rejected']}[o.status] || [o.status,'stage-listed']);
  const notice = o => (o.warnings||[]).length
    ? `<details class="offer-warnings"><summary>Hinweise zur Erkennung (${o.warnings.length})</summary><ul>${o.warnings.map(w=>`<li>${esc(w)}</li>`).join('')}</ul></details>` : '';
  function diySummary(value) {
    return `<div class="offer-diy-summary"><span>Preis mit Eigenleistungen (Restangebot): <strong>${value.complete?fmt(value.remaining_gross)+' brutto':'Noch nicht berechenbar'}</strong></span><span>${value.selected_count} ausgewählte Position(en) · Angebotsanteil: ${value.selected_gross==null?'Betrag offen':fmt(value.selected_gross)+' brutto'}</span>${value.reason?`<span>${esc(value.reason)}</span>`:''}<small>Planungsszenario: Material- und Werkzeugkosten für die Eigenleistung kommen gegebenenfalls hinzu. Brutto wird proportional zum Angebotsnetto geschätzt. Die verbindliche Auftragssumme bleibt unverändert.</small></div>`;
  }
  function diyPreview(o, positions) {
    const selected=positions.filter(p=>p.own_work&&!p.optional),total=selected.reduce((sum,p)=>sum+(readMoney(p.net_amount)||0),0);
    let reason='';
    if(selected.some(p=>readMoney(p.net_amount)==null||!Number.isFinite(readMoney(p.net_amount))))reason='Bei ausgewählten Positionen fehlen Nettobeträge.';
    else if(selected.length&&(o.net==null||Number(o.net)<=0||o.gross==null))reason='Für den Bruttopreis müssen Angebotsnetto und Angebotsbrutto bekannt sein.';
    else if(selected.length&&total>Number(o.net)+.000001)reason='Die ausgewählten Positionen übersteigen die Angebotsnettosumme. Bitte Beträge prüfen.';
    const deduction=reason?null:selected.length?Math.round((total*Number(o.gross)/Number(o.net)+Number.EPSILON)*100)/100:0;
    return {selected_count:selected.length,selected_gross:deduction,remaining_gross:reason?null:Number(o.gross)-deduction,complete:!reason,reason};
  }
  const parsedPositions=o=>(o.positions||[]).length?`<details class="offer-diy-plan"><summary>Positionen & mögliche Eigenleistungen (${o.positions.length})</summary><div class="offer-position-body"><form data-offer-diy="${o.id}"><div class="tablewrap"><table><thead><tr><th>Eigenleistung</th><th>Pos.</th><th>Leistung</th><th>Menge</th><th>Netto</th></tr></thead><tbody>${o.positions.map(p=>`<tr><td><input type="checkbox" name="own_work" data-diy-position value="${p.id}" aria-label="Position ${esc(p.number)} als Eigenleistung planen" ${p.own_work?'checked':''} ${p.optional?'disabled title="Optionale Position – nicht in der Angebotssumme enthalten"':''}></td><td>${esc(p.number)}</td><td>${esc(p.description)}${p.optional?' · Optional':''}</td><td>${esc(p.quantity)} ${esc(p.unit)}</td><td>${fmt(p.net_amount)}</td></tr>`).join('')}</tbody></table></div><div data-diy-summary>${diySummary(o.diy_estimate||diyPreview(o,o.positions))}</div><div class="offer-form-actions"><button type="submit" class="primary mini">Auswahl speichern</button></div></form></div></details>`:'';
  function attachmentSection(o){
    return `<section class="offer-attachments"><div class="offer-attachment-body"><div class="offer-attachment-list">${(o.attachments||[]).map(d=>`<div class="offer-attachment-row"><span>${esc(d.filename)}</span><div class="offer-attachment-actions">${d.view_url?`<a class="mini" target="_blank" rel="noopener" href="${esc(d.view_url)}">Öffnen</a>`:''}<a class="mini" href="${esc(d.download_url)}">Herunterladen</a><button type="button" class="offer-tile-icon danger" data-attachment-delete="${o.id}:${d.id}" aria-label="Anhang ${esc(d.filename)} löschen" title="Anhang löschen">${icon('trash')}</button></div></div>`).join('')||'<p class="muted">Noch keine weiteren Anhänge.</p>'}</div><form data-offer-attachments="${o.id}" class="offer-attachment-upload"><label>Weitere Dateien (PDF, DOCX, TXT oder Bilder)<input type="file" name="files" multiple required accept=".pdf,.docx,.txt,.jpg,.jpeg,.png,.webp"></label><button type="submit" class="primary mini">Anhänge hochladen</button></form><small>Die Anhänge werden auch unter Dokumente geführt. Das ursprüngliche Angebots-PDF bleibt erhalten.</small></div></section>`;
  }


  function offerTaxRate(o){
    const stored=Number(o.tax_rate);
    if(o.tax_rate!=null&&[19,7,0].includes(stored)&&o.net!=null&&o.gross!=null&&Math.abs(Math.round(Number(o.net)*100*(1+stored/100))-Math.round(Number(o.gross)*100))<=1)return stored;
    if(o.net>0&&o.gross!=null){
      return [19,7,0].find(rate=>Math.abs(Math.round(Number(o.net)*100*(1+rate/100))-Math.round(Number(o.gross)*100))<=1)??'manual';
    }
    return o.gross!=null&&o.net==null&&o.vat!=null?'manual':19;
  }
  function taxField(o){
    const rate=offerTaxRate(o);
    return `<label>Umsatzsteuer<select name="amount_tax_rate" data-offer-tax aria-label="Umsatzsteuersatz">${[19,7,0,'manual'].map(value=>`<option value="${value}" ${value===rate?'selected':''}>${value==='manual'?'Manuell / gemischt':value===0?'0 % / keine Umsatzsteuer':value+' %'}</option>`).join('')}</select></label>`;
  }
  function calculateOfferAmounts(form, source){
    const select=form.querySelector('[data-offer-tax]');if(!select||select.value==='manual')return;
    const rate=Number(select.value),read=name=>PHBUI.currency.parse(form.elements.namedItem(name)?.value);
    const base=read(source);if(base==null){for(const name of ['gross','net','vat'])if(name!==source)form.elements.namedItem(name).value='';return;}
    if(!Number.isFinite(base)||base<0)return;
    const cents=Math.round(base*100),factor=1+rate/100;
    const gross=source==='net'?Math.round(cents*factor):cents,net=source==='net'?cents:Math.round(cents/factor);
    for(const [name,value] of [['gross',gross],['net',net],['vat',gross-net]]){
      const input=form.elements.namedItem(name);if(input&&name!==source)input.value=PHBUI.currency.format(value/100);
    }
    form.dataset.offerAmountSource=source;
  }
  document.addEventListener('input',event=>{
    // A restored draft already holds matching amounts; recalculating field by field would clear them.
    const form=event.target.form;if(!form?.querySelector('[data-offer-tax]')||form.dataset.phbRestoring)return;
    if(['gross','net'].includes(event.target.name))calculateOfferAmounts(form,event.target.name);
    else if(event.target.name==='vat')form.querySelector('[data-offer-tax]').value='manual';
    if(form.id==='offerEditForm'&&form.querySelector('[data-offer-tax]').value==='manual'&&['gross','net','vat'].includes(event.target.name)){
      const cents=name=>Math.round(PHBUI.currency.parse(form.elements.namedItem(name).value)*100);
      const vat=cents('vat'),net=event.target.name==='gross'?cents('gross')-vat:cents('net');
      if(Number.isFinite(vat)&&Number.isFinite(net)&&net>=0){
        if(event.target.name==='gross')form.elements.net.value=PHBUI.currency.format(net/100);
        else form.elements.gross.value=PHBUI.currency.format((net+vat)/100);
      }
    }
  });
  document.addEventListener('input',event=>{if(event.target.form?.id==='offerEditForm')updateOfferAmountHint(event.target.form);});
  document.addEventListener('change',event=>{
    if(!event.target.matches('[data-offer-tax]'))return;
    const form=event.target.form,source=form.elements.gross.readOnly?'net':form.dataset.offerAmountSource||(form.elements.gross.value?'gross':'net');
    if(form.id==='offerEditForm'){form.elements.vat.readOnly=event.target.value!=='manual';form.querySelector('[data-offer-vat]').hidden=event.target.value!=='manual';}
    if(!form.dataset.phbRestoring)calculateOfferAmounts(form,source);updateOfferAmountHint(form);if(form.matches('[data-review],[data-version-review]'))checkPositions(form);
  });
  function offerDateField(name, title, value){
    const iso=window.PHBOfferDates.iso(value);
    // Unrecognized historical/OCR text stays visible until explicitly corrected.
    return `<label>${title}<input name="${name}" type="${iso===null?'text':'date'}" value="${esc(iso===null?value:iso)}" ${iso===null?'placeholder="Datum korrigieren (TT.MM.JJJJ)"':''}></label>`;
  }
  function updateOfferAmountHint(form){
    const hint=form.querySelector('[data-offer-amount-hint]');if(!hint)return;
    const subtotal=Number(hint.dataset.positionNet)/100,net=PHBUI.currency.parse(form.elements.net.value);
    const different=Number.isFinite(net)&&Math.abs(Math.round(net*100)-Math.round(subtotal*100))>0;
    hint.textContent=hint.dataset.positionMissing==='true'?'Einzelpositionen unvollständig · Gesamtbetrag separat korrigierbar.':
      'Einzelpositionen: '+fmt(subtotal)+' netto'+(different?' · Abweichung: '+fmt(net-subtotal):'')+'. Positionen bleiben unverändert.';
    hint.classList.toggle('offer-error',different||hint.dataset.positionMissing==='true');
  }
  function editableOfferTotal(o){const included=(o.positions||[]).filter(p=>!p.optional);return included.length===1&&Number(included[0].quantity||1)===1;}
  function editFields(o){
    const recognized=o.vendor==='Firma nicht erkannt'?'':o.vendor;
    return `<div class="offer-field-row offer-field-row-two">
      <label>Anbieter / Firma<select name="contractor_id" data-offer-company data-recognized-name="${esc(recognized)}" required>${companyOptions(o.contractor_id,recognized)}</select></label>
      <label>Kategorie / Gewerk<select name="category" required>${categoryOptions(o.category)}</select></label>
    </div><div class="offer-field-row offer-field-row-three">
      <label>Angebotsnummer<input name="number" value="${esc(o.number)}" maxlength="100"></label>
      ${offerDateField('issued','Datum',o.issued)}
      ${offerDateField('expires','Gültig bis',o.expires)}
    </div><div class="offer-field-row offer-field-row-three offer-amount-row">
      <input type="hidden" name="amounts_token" value="${esc(o.positions_token)}">
      <label>Brutto (€)<input name="gross" aria-label="Angebot brutto" inputmode="decimal" value="${o.gross==null?'':esc(PHBUI.currency.format(o.gross))}"></label>
      ${taxField(o)}
      <label>Netto (€)<input name="net" aria-label="Angebot netto" inputmode="decimal" value="${o.net==null?'':esc(PHBUI.currency.format(o.net))}"></label>
      <label data-offer-vat ${offerTaxRate(o)==='manual'?'':'hidden'}>Umsatzsteuer (€)<input name="vat" aria-label="Angebot Umsatzsteuer" inputmode="decimal" value="${o.vat==null?'':esc(PHBUI.currency.format(o.vat))}" ${offerTaxRate(o)==='manual'?'':'readonly'}></label>
      ${!editableOfferTotal(o)?`<small class="offer-wide" data-offer-amount-hint data-position-net="${esc((o.positions||[]).filter(p=>!p.optional).reduce((sum,p)=>sum+Math.round(Number(p.net_amount||0)*100),0))}" data-position-missing="${(o.positions||[]).some(p=>!p.optional&&p.net_amount==null)}" role="status" aria-live="polite"></small>`:''}
    </div><label>Notizen<textarea name="notes" rows="3" maxlength="2000">${esc(o.notes)}</textarea></label>`;
  }
  function fields(o) {
    const recognized=o.vendor==='Firma nicht erkannt'?'':o.vendor;
    return `<label>Anbieter / Firma<select name="contractor_id" data-offer-company data-recognized-name="${esc(recognized)}" required>${companyOptions(o.contractor_id,recognized)}</select><small>${o.contractor_id?'Mit den Stammdaten verknüpft.':'Bitte eine vorhandene Firma wählen oder den erkannten Anbieter ausdrücklich neu anlegen.'}</small></label>
      <label>Bruttogesamtbetrag (€)<input name="gross" inputmode="decimal" value="${o.gross==null?'':esc(o.gross)}" required placeholder="z. B. 12.450,00"></label>
      ${taxField(o)}
      <label>Netto (€)<input name="net" inputmode="decimal" value="${o.net==null?'':esc(o.net)}"></label>
      <label>MwSt. (€)<input name="vat" inputmode="decimal" value="${o.vat==null?'':esc(o.vat)}"></label>
      <label>Kategorie / Gewerk<select name="category" required>${categoryOptions(o.category)}</select></label>
      <label>Kostenplanposition <select name="budget_line_id">${budgetOptions(o.budget_line_id)}</select></label>
      <details class="offer-extra-fields offer-wide"><summary>Weitere Angaben (optional)</summary><div class="offer-extra-grid">
        <label>Angebotsnummer<input name="number" value="${esc(o.number)}" maxlength="100"></label>
        ${offerDateField('issued','Datum',o.issued)}
        ${offerDateField('expires','Gültig bis',o.expires)}
        <label class="offer-wide">Notiz<textarea name="notes" rows="2" maxlength="2000">${esc(o.notes)}</textarea></label>
      </div></details>`;
  }

  function positionCard(p={}, idx=0, expanded=false) {
    const num=p.number==null ? String(idx+1) : String(p.number);
    const text=p.description||'';
    const moneyInput = val => val==null ? '' : esc(val);
    return `<details class="offer-position-row" data-position-row ${p.id?`data-position-id="${p.id}"`: ''} ${expanded?'open':''}>
      <summary class="offer-position-title"><strong data-position-label>Pos. ${esc(num)} · ${esc(text||'Neue Position')}</strong><span class="offer-position-flags" data-position-flags></span><span class="offer-position-amount">${p.optional?'Optional · ':''}${p.net_amount==null?'Betrag offen':fmt(p.net_amount)+' netto'}</span></summary>
      <div class="offer-position-fields">
        <label>Positionsnummer<input name="position-${idx}-number" data-position-field="number" value="${esc(num)}" maxlength="30" placeholder="z. B. 3.2"></label>
        <label class="offer-position-description">Leistungsbeschreibung<input name="position-${idx}-description" data-position-field="description" value="${esc(text)}" maxlength="300" placeholder="z. B. Leitungen verlegen" required></label>
        <label>Leistungsgruppe / Beiblatt<input name="position-${idx}-section" data-position-field="section" value="${esc(p.section||'')}" maxlength="170" placeholder="z. B. Elektro oder Anlage 2"></label>
        <label>Menge<input name="position-${idx}-quantity" data-position-field="quantity" inputmode="decimal" value="${moneyInput(p.quantity)}" placeholder="1"></label>
        <label>Einheit<input name="position-${idx}-unit" data-position-field="unit" value="${esc(p.unit||'')}" maxlength="40" placeholder="Stk., m², Std."></label>
        <label>Einzelpreis netto (€)<input name="position-${idx}-unit_price" data-position-field="unit_price" data-euro="true" inputmode="decimal" value="${moneyInput(p.unit_price)}" placeholder="0,00"></label>
        <label>Positionssumme netto (€)<input name="position-${idx}-net_amount" data-position-field="net_amount" data-euro="true" inputmode="decimal" value="${moneyInput(p.net_amount)}" placeholder="0,00"></label>
        <label>Optionaler Positionsbetrag (€)<input name="position-${idx}-optional_amount" data-position-field="optional_amount" data-euro="true" inputmode="decimal" value="${moneyInput(p.optional_amount)}" placeholder="Nur bei optionaler Position"></label>
        <label>PDF-Seite (optional)<input name="position-${idx}-page" data-position-field="page" type="number" min="1" max="9999" step="1" value="${moneyInput(p.page)}" placeholder="Seite"></label>
        <label class="offer-position-optional"><input type="checkbox" name="position-${idx}-optional" data-position-field="optional" ${p.optional?'checked':''}> Optionale / nicht beauftragte Position</label>
        <label class="offer-position-optional"><input type="checkbox" name="position-${idx}-own_work" data-position-field="own_work" ${p.own_work?'checked':''}> Als mögliche Eigenleistung planen</label>
        <div class="offer-position-tools"><button type="button" class="mini" data-position-calculate>Aus Menge × Einzelpreis berechnen</button><button type="button" class="offer-text-danger" data-position-remove>Position entfernen</button></div>
      </div>
    </details>`;
  }

  function positionEditor(o, persistent=false) {
    const positions=o.positions||[];
    return `<section class="offer-positions-editor offer-wide" data-positions-editor>
      <div class="offer-positions-head"><div><h4>Einzelpositionen</h4><p>Optional zählt nicht zur Summe. Eigenleistung bleibt enthalten; der Abzug ist ein Planungsszenario.</p></div>
      <button type="button" class="mini" data-position-add>+ Position hinzufügen</button></div>
      <div class="offer-position-overview" data-position-overview aria-live="polite"></div>
      <div class="offer-position-toolbar">
        <label class="offer-position-search">${icon('search')}<input type="search" data-position-search aria-label="Positionen suchen" placeholder="Position suchen" data-phb-ignore-dirty="true"></label>
        <label><select data-position-filter aria-label="Positionsfilter" data-phb-ignore-dirty="true"><option value="all">Alle Positionen</option><option value="included">In Angebotssumme</option><option value="optional">Optional</option><option value="own">Eigenleistung</option><option value="external">Ohne Eigenleistung</option></select></label>
        <span data-position-visible-count></span>
      </div>
      <div class="offer-position-list" data-position-list>${positions.map((p,i)=>positionCard(p,i,!persistent&&i===0)).join('')}</div>
      <p class="offer-position-empty" data-position-filter-empty hidden>Keine passenden Positionen.</p>
      <p class="offer-position-empty" data-position-empty ${positions.length?'hidden':''}>Keine Positionen vorhanden. Bitte mindestens eine Position ergänzen.</p>
      <div class="offer-positions-reconcile" data-position-summary role="status" aria-live="polite"></div>
      <p class="offer-positions-footnote">¹ Vergleich ohne Eigenleistungspositionen. Eigene Material- und Werkzeugkosten kommen ggf. hinzu; die verbindliche Auftragssumme bleibt unverändert.</p>
    </section>`;
  }
  function positionRows(editor){
    return [...editor.querySelectorAll('[data-position-row]')].map(row=>{
      const field=name=>row.querySelector(`[data-position-field="${name}"]`);
      return {row,number:field('number').value,description:field('description').value,section:field('section').value,
        optional:field('optional').checked,own_work:field('own_work').checked,
        net_amount:readMoney(field('net_amount').value),optional_amount:readMoney(field('optional_amount').value)};
    });
  }
  function applyPositionFilters(editor){
    if(!editor)return;
    const mode=editor.querySelector('[data-position-filter]').value,query=editor.querySelector('[data-position-search]').value.trim().toLocaleLowerCase('de');
    const rows=positionRows(editor);let visible=0;
    for(const p of rows){
      const matches=(!query||[p.number,p.description,p.section].join(' ').toLocaleLowerCase('de').includes(query))&&
        (mode==='all'||mode==='included'&&!p.optional||mode==='optional'&&p.optional||mode==='own'&&p.own_work||mode==='external'&&!p.own_work);
      p.row.hidden=!matches;if(matches)visible++;
    }
    editor.querySelector('[data-position-visible-count]').textContent=visible+' / '+rows.length;
    editor.querySelector('[data-position-filter-empty]').hidden=visible>0||rows.length===0;
  }
  function resetPositionFilters(editor){
    if(!editor)return;editor.querySelector('[data-position-filter]').value='all';editor.querySelector('[data-position-search]').value='';applyPositionFilters(editor);
  }
  function updatePositionOverview(form){
    const editor=form.querySelector('[data-positions-editor]');if(!editor)return;
    const rows=positionRows(editor),included=rows.filter(p=>!p.optional),optional=rows.filter(p=>p.optional),own=included.filter(p=>p.own_work);
    const sum=(rows,optional=false)=>{
      const values=rows.map(p=>optional?p.optional_amount??p.net_amount:p.net_amount),missing=values.some(v=>v==null||!Number.isFinite(v));
      return fmt(values.reduce((n,v)=>n+(Number.isFinite(v)?Math.round(v*100):0),0)/100)+(missing?' + offen':'');
    };
    const gross=PHBUI.currency.parse(form.elements.namedItem('gross')?.value),net=PHBUI.currency.parse(form.elements.namedItem('net')?.value);
    const scenario=diyPreview({gross,net},rows);
    const metric=(label,value,note)=>`<div><span>${label}</span><strong>${esc(value)}</strong><small>${note}</small></div>`;
    editor.querySelector('[data-position-overview]').innerHTML=
      metric('In Angebotssumme',sum(included),included.length+' Positionen · netto')+
      metric('Optional zusätzlich',sum(optional,true),optional.length+' Positionen · nicht enthalten')+
      metric('Davon Eigenleistung',sum(own),own.length+' Positionen · enthalten, netto')+
      metric('Restangebot im Vergleich',scenario.complete&&gross!=null?fmt(scenario.remaining_gross):'Noch offen','Ohne Eigenleistung · brutto¹');
    for(const p of rows){
      p.row.dataset.positionOptional=String(p.optional);p.row.dataset.positionOwn=String(p.own_work);
      p.row.querySelector('[data-position-label]').textContent=`Pos. ${p.number||'–'} · ${p.description||'Neue Position'}`;p.row.querySelector('[data-position-label]').title=p.description;
      p.row.querySelector('[data-position-flags]').innerHTML=`<span class="offer-position-pill ${p.optional?'optional':'included'}">${p.optional?'Optional · nicht enthalten':'Enthalten'}</span>`+(p.own_work?'<span class="offer-position-pill own">Eigenleistung</span>':'')+(p.row.dataset.positionInvalid==='true'?'<span class="offer-position-pill error">Bitte prüfen</span>':'');
      const amount=p.optional?p.optional_amount??p.net_amount:p.net_amount;
      p.row.querySelector('.offer-position-amount').textContent=amount==null||!Number.isFinite(amount)?'Betrag offen':fmt(amount)+' netto';
    }
    PHBUI.decorateSelect(editor.querySelector('[data-position-filter]'),'filter');applyPositionFilters(editor);
  }
  document.addEventListener('input',event=>{if(event.target.matches('[data-position-search]'))applyPositionFilters(event.target.closest('[data-positions-editor]'));});
  document.addEventListener('change',event=>{if(event.target.matches('[data-position-filter]'))applyPositionFilters(event.target.closest('[data-positions-editor]'));});
  function collectDraft(form) {
    const data=readForm(form);
    data.positions=[...form.querySelectorAll('[data-position-row]')].map(row=>{
      const field=name=>row.querySelector(`[data-position-field="${name}"]`);
      return {id:row.dataset.positionId?Number(row.dataset.positionId):undefined,number:field('number').value,description:field('description').value,
        section:field('section').value,quantity:field('quantity').value,
        unit:field('unit').value,unit_price:field('unit_price').value,
        net_amount:field('net_amount').value,optional_amount:field('optional_amount').value,
        page:field('page').value,optional:field('optional').checked,own_work:field('own_work')?.checked||false};
    });
    for(const item of data.positions){
      for(const field of ['unit_price','net_amount','optional_amount']){
        if(item[field]==='')continue;
        const value=PHBUI.currency.parse(item[field]);
        if(!Number.isFinite(value))throw Error('Ungültiger Positionsbetrag: '+field);
        item[field]=String(value);
      }
    }
    return data;
  }
  function readMoney(raw) {
    const text=String(raw??'').trim();
    if (!text) return null;
    const normalized=/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(text)
      ? text.replace(/\./g,'').replace(',','.') : text.replace(',','.');
    const n=Number(normalized);
    return Number.isFinite(n)&&n>=0?n:NaN;
  }
  function checkPositions(form) {
    const summary=form.querySelector('[data-position-summary]');
    if (!summary) return {warning:false};
    let valid=true;
    if(form.id==='offerPositionsForm'){calculatePositionTotals(form);valid=validateLivePositions(form);}
    updatePositionOverview(form);
    if(!valid){summary.textContent='Bitte die oben markierten Positionen prüfen.';return {warning:true};}
    const positions=collectDraft(form).positions;
    const included=positions.filter(p=>!p.optional);
    const subtotal=included.reduce((acc,p)=>acc+(readMoney(p.net_amount)||0),0);
    const missing=included.filter(p=>readMoney(p.net_amount)==null||Number.isNaN(readMoney(p.net_amount))).length;
    const formNet=readMoney(form.elements.namedItem('net')?.value);
    const formGross=readMoney(form.elements.namedItem('gross')?.value);
    const formVat=readMoney(form.elements.namedItem('vat')?.value);
    const target=formNet==null&&formGross!=null&&formVat!=null?formGross-formVat:formNet;
    const different=target!=null && Number.isFinite(target) && included.length && missing===0 && Math.abs(subtotal-target)>0.025;
    const matching=target!=null && Number.isFinite(target) && included.length && missing===0 && !different;
    const invalid=[...form.querySelectorAll('[data-position-row] input')].some(input=>!input.validity.valid);
    summary.classList.toggle('offer-position-alert',Boolean(different||missing||invalid));
    summary.innerHTML=`<strong>${positions.length} Positionen</strong> · ${fmt(subtotal)} netto (ohne ${positions.length-included.length} optionale)`
      +(missing?`<span>${missing} Position(en) ohne erfassten Nettobetrag.</span>`:'')
      +(different?`<span>Abweichung zur Angebotsnettosumme: ${fmt(subtotal-target)}. Bitte Preise und Gesamtbetrag prüfen.</span>`:'')
      +(matching?'<span>✓ Positionssumme und Angebotsnetto stimmen überein.</span>':'')
      +(!matching&&!different&&target==null?'<span>Für den Nettovergleich bitte auch Angebot netto oder MwSt. prüfen.</span>':'');
    form.querySelector('[data-position-empty]').hidden=positions.length>0;
    return {warning:Boolean(different||missing||invalid),different,missing};
  }

  function renderVersionDraft(o) {
    const id=Number(o.offer_id),v=Number(o.version);
    return `<article class="offer-card offer-draft-card offer-version-draft" data-version-card="${id}:${v}">
      <div class="offer-card-head"><div><span class="offer-stage stage-draft">Neue Version ${v} – prüfen</span>
      <h3>${esc(o.current_vendor)} · ${esc(o.filename)}</h3>
      <p>Bestehendes Angebot #${id}</p></div></div>
      <p class="offer-version-note">Die bisherige Version bleibt sichtbar und unverändert, bis du diese Version freigibst.</p>
      ${notice(o)}<form class="offer-review-form" data-version-review="${id}:${v}">${fields(o)}${positionEditor(o)}
      <div class="offer-form-actions"><button type="button" class="primary" data-version-activate="${id}:${v}">Version ${v} als aktuell übernehmen</button>
      <button type="submit" class="mini">Versionsentwurf speichern</button>
      <button type="button" class="offer-text-danger" data-version-discard="${id}:${v}">Entwurf verwerfen</button></div></form></article>`;
  }

  function versionHistory(o) {
    const versions=(o.versions||[]).filter(v=>v.state!=='draft');
    if(!versions.length) return '';
    return `<details class="offer-version-history" data-version-history="${o.id}"><summary>Versionshistorie (${versions.length}) · aktuell: Version ${o.current_version||1}</summary>
      <div class="offer-version-content" data-version-content="${o.id}"><p>Historie öffnen, um ältere PDFs und Positionen einzusehen.</p></div></details>`;
  }

  function historicRows(data) {
    return (data.positions||[]).length ? `<div class="tablewrap"><table><thead><tr><th>Pos.</th><th>Leistung</th><th>Menge</th><th>Netto</th></tr></thead><tbody>
      ${data.positions.map(p=>`<tr><td>${esc(p.number)}</td><td>${esc(p.description)}</td><td>${esc(p.quantity)} ${esc(p.unit)}</td><td>${fmt(p.net_amount)}</td></tr>`).join('')}
      </tbody></table></div>`:'<p>Keine Einzelpositionen hinterlegt.</p>';
  }

  function renderHistory(versions) {
    return versions.map(v=>{const d=v.snapshot||{};
      const label=v.state==='current'?'Aktuelle Version':v.state==='historical'?'Frühere Version':'Verworfener Entwurf';
      const link=v.document_id?`<a href="/api/documents/${v.document_id}/preview" target="_blank" rel="noopener">Original-PDF öffnen ↗</a>`:'Manuell erfasst';
      return `<details class="offer-version-record"><summary><strong>Version ${v.version}: ${esc(label)}</strong><span>${fmt(d.gross)} · ${esc(d.number||'Ohne Nummer')}</span></summary>
        <div class="offer-version-record-details"><p><b>Anbieter:</b> ${esc(d.vendor)} · <b>Datum:</b> ${esc(d.issued||'–')} · <b>Kategorie:</b> ${esc(d.category||'–')}</p>
        <p><b>Netto:</b> ${fmt(d.net)} · <b>Brutto:</b> ${fmt(d.gross)} · <b>Damals:</b> ${esc(d.status||'–')}</p>
        <p><b>PDF:</b> ${link}</p>${d.notes?`<p><b>Notizen:</b> ${esc(d.notes)}</p>`:''}
        ${historicRows(d)}</div></details>`;
    }).join('');
  }

  function versionUpload(o) {
    return `<details class="offer-version-upload-details"><summary>Neue PDF-Version hochladen</summary><form class="offer-version-upload" data-version-upload="${o.id}">
      <label>Neue PDF-Version hochladen<input type="file" name="file" accept=".pdf,application/pdf" required></label>
      <label>Analyseart<select name="analysis_mode"><option value="local">Lokal</option><option value="ai">ChatGPT</option></select></label>
      <button type="submit" class="mini">Neue Version analysieren</button>
      <span data-version-upload-status="${o.id}" role="status"></span></form></details>`;
  }

  function renderDraft(o) {
    const [label,color] = stage(o);
    return `<article class="offer-card offer-draft-card" data-offer-card="${o.id}"><div class="offer-card-head"><div><span class="offer-stage ${color}">${label}</span><h3>${esc(o.filename)}</h3><p>Werte bitte vor der Übernahme prüfen.</p></div></div>
      ${notice(o)}<form class="offer-review-form" data-review="${o.id}">${fields(o)}${positionEditor(o)}
      <div class="offer-form-actions"><button type="button" class="primary" data-offer-promote="${o.id}">Geprüft – in Liste übernehmen</button><button type="submit" class="mini">Entwurf zwischenspeichern</button>${o.can_delete?`<button type="button" class="offer-text-danger" data-offer-delete="${o.id}">Entwurf löschen</button>`:''}</div></form></article>`;
  }

  function billingBlock(o) {
    const b=o.billing;
    if(!b)return '';
    const percent=Math.max(0,Math.min(100,Number(b.percent)||0));
    const flag=b.stage==='overrun'?'Überziehung':b.stage==='fully_billed'?'Vollständig abgerechnet':b.stage==='warning'?'Über 80 % abgerechnet':'Im Rahmen';
    const invoices=(b.invoices||[]).map(r=>`<tr><td><a href="/belege/${r.id}">${esc(r.number||'Rechnung #'+r.id)}</a><small>${esc(r.date||'')} · ${esc(r.billing_type)}</small></td><td>${fmt(r.gross)}</td><td>${r.advance_deduction?'-'+fmt(r.advance_deduction):'–'}</td><td>${fmt(r.counted)}</td><td>${fmt(r.paid)}</td></tr>`).join('');
    return `<section class="offer-billing offer-billing-${esc(b.stage)}" aria-label="Rechnungen und Abrechnungsstand">
      <div class="offer-billing-heading"><strong>Rechnungen & Abrechnungsstand</strong><span class="offer-billing-flag">${flag}</span></div>
      <div class="offer-billing-numbers"><span>Angebot: <b>${fmt(b.agreed)}</b></span><span>Abgerechnet: <b>${fmt(b.billed)}</b></span><span>Bezahlt: <b>${fmt(b.paid)}</b></span><span>Rest: <b>${fmt(b.remaining)}</b></span></div>
      <div class="offer-progress" role="progressbar" aria-label="Anteil der Angebotssumme abgerechnet" aria-valuenow="${esc(Math.round(b.percent))}" aria-valuemin="0" aria-valuemax="100"><span style="width:${percent}%"></span></div>
      <p class="offer-billing-help">${b.stage==='overrun'?`Die gebuchten Rechnungen liegen ${fmt(Math.abs(b.remaining))} über dem angenommenen Angebot. Nachträge prüfen.`:b.stage==='warning'?'Die Angebotssumme ist zu mindestens 80 % ausgeschöpft. Weitere Teilrechnungen prüfen.':'Nur gebuchte Rechnungen zählen. Offene Zahlungen werden gesondert ausgewiesen.'}</p>
      <details class="offer-billing-details"><summary>Rechnungen anzeigen (${b.invoices.length})</summary>
      ${invoices?`<div class="tablewrap"><table><thead><tr><th>Rechnung</th><th>Dokumentbrutto</th><th>Verrechnete Abschläge</th><th>Neu abgerechnet</th><th>Bezahlt</th></tr></thead><tbody>${invoices}</tbody></table></div>`:'<p>Zu diesem angenommenen Angebot sind noch keine gebuchten Rechnungen verknüpft.</p>'}</details>
      <a class="mini" href="/belege?offer_id=${o.id}">Rechnung zuordnen / hochladen →</a>
    </section>`;
  }

  function paymentIndicator(o){
    if(!['Angenommen','Beauftragt'].includes(o.status)||!o.billing)return '';
    const agreed=Number(o.billing.agreed),paid=Number(o.billing.paid)||0;
    if(!Number.isFinite(agreed)||agreed<=0)return '';
    const percentage=Math.max(0,paid/agreed*100),width=Math.min(100,percentage);
    const label=new Intl.NumberFormat('de-DE',{maximumFractionDigits:0}).format(percentage)+' % bezahlt';
    const description=fmt(paid)+' von '+fmt(agreed)+' bezahlt';
    return `<span class="offer-tile-paid" title="${esc(description)}"><span class="offer-tile-paid-track" role="progressbar" aria-label="Bezahlter Anteil des Auftrags" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${width}" aria-valuetext="${esc(description)}"><span style="width:${width}%"></span></span><small>${esc(label)}</small></span>`;
  }
  function renderListed(o) {
    const [label,color]=stage(o);
    const accepted=['Angenommen','Beauftragt'].includes(o.status);
    const rejected=o.status==='Abgelehnt';
    const invoiceCount=o.billing?.linked_invoices?.length??o.billing?.invoices?.length??0;
    const meta=[o.category,o.issued||'Ohne Datum'].filter(Boolean).map(esc).join(' · ');
    const actions=accepted
      ? (o.payment_completed?`<span class="offer-payment-completed">Vollständig bezahlt</span><button class="offer-tile-icon" type="button" data-offer-payment-completed="${o.id}" aria-label="Zahlungsabschluss zurücknehmen" title="Zahlungsabschluss zurücknehmen">${icon('history')}</button>`:`<button class="mini" type="button" data-offer-payment-completed="${o.id}" aria-label="Angebot als vollständig bezahlt markieren">Als bezahlt markieren</button>`)
      : `<button class="primary mini" type="button" data-offer-accept="${o.id}">Annehmen</button>${rejected?`<button class="mini" type="button" data-offer-relist="${o.id}">Wieder aufnehmen</button>`:`<button class="mini" type="button" data-offer-reject="${o.id}">Ablehnen</button>`}`;
    const corner=`<div class="offer-tile-corner-actions"><button class="offer-tile-icon" type="button" data-offer-edit="${o.id}" aria-label="Angebot bearbeiten" title="Angebot bearbeiten">${icon('pencil')}</button>${accepted?`<button class="offer-tile-icon" type="button" data-offer-invoices="${o.id}" aria-label="Zugeordnete Rechnungen anzeigen: ${invoiceCount}" title="Zugeordnete Rechnungen anzeigen">${icon('receipt')}<span class="offer-icon-badge">${invoiceCount}</span></button>`:''}${PHBWorkUI.button('offer',o.id,'offer-tile-icon')}${o.can_delete?`<button class="offer-tile-icon danger" type="button" data-offer-delete="${o.id}" aria-label="Angebot löschen" title="Angebot löschen">${icon('trash')}</button>`:''}</div>`;
    return `<article class="offer-card offer-list-card offer-tile ${accepted?'offer-tile-with-payment':''}" data-offer-card="${o.id}">
      <div class="offer-tile-header"><div class="offer-tile-status">${offerSumMode?`<label class="offer-sum-choice" title="Für die Berechnung auswählen"><input type="checkbox" data-offer-sum="${o.id}" aria-label="Angebot von ${esc(o.vendor)} zur Summe auswählen" ${offerSumIds.has(Number(o.id))?'checked':''}></label>`:''}<span class="offer-stage ${color}">${label}</span></div>${corner}</div>
      <a href="/angebote/${o.id}" class="offer-tile-open" data-offer-details="${o.id}"
        data-offer-page-link
        aria-label="Details zu ${esc(o.vendor)} öffnen">
        <strong class="offer-tile-vendor">${esc(o.vendor)}</strong>
        <span class="offer-tile-meta">${meta}${o.number?` · Nr. ${esc(o.number)}`:''}</span>
        <strong class="offer-tile-price">${fmt(accepted?o.agreed_gross:o.gross)}</strong>
        ${paymentIndicator(o)}
        <span class="offer-tile-chevron" aria-hidden="true">→</span>
      </a>
      <div class="offer-actions offer-tile-actions">${actions}</div>
    </article>`;
  }

  function openOfferInvoices(id){
    const o=offers.find(item=>Number(item.id)===Number(id));
    if(!o||!['Angenommen','Beauftragt'].includes(o.status))return;
    const billing=o.billing||{};
    const invoices=billing.linked_invoices||billing.invoices||[];
    $('offerInvoicesTitle').textContent='Rechnungen · '+o.vendor;
    $('offerInvoicesMeta').textContent=(o.number?'Angebot '+o.number+' · ':'')+invoices.length+' zugeordnete Belege';
    const rows=invoices.map(r=>`<tr><td><strong>${esc(r.number||r.filename||'Rechnung #'+r.id)}</strong><small>${esc(r.supplier||o.vendor)} · ${esc(r.date||'Ohne Datum')}</small></td><td><span class="offer-invoice-status">${esc(r.status||'Gebucht')}</span><small>${esc(r.billing_type||r.kind||'Rechnung')}</small></td><td>${fmt(r.gross)}</td><td>${fmt(r.counted)}</td><td>${fmt(r.paid)}</td><td><div class="offer-invoice-row-actions"><a class="mini" href="/api/receipts/${r.id}/preview" target="_blank" rel="noopener">Original ansehen</a><a class="mini" href="/belege/${r.id}">Bearbeiten</a></div></td></tr>`).join('');
    $('offerInvoicesContent').innerHTML=`<section class="offer-invoice-summary"><span>Auftragswert <b>${fmt(billing.agreed??o.agreed_gross)}</b></span><span>Gebucht <b>${fmt(billing.billed)}</b></span><span>Bezahlt <b>${fmt(billing.paid)}</b></span><span>Rest <b>${fmt(billing.remaining)}</b></span></section>${rows?`<div class="tablewrap"><table><thead><tr><th>Beleg</th><th>Status / Art</th><th>Brutto</th><th>Angerechnet</th><th>Bezahlt</th><th>Aktionen</th></tr></thead><tbody>${rows}</tbody></table></div>`:'<p class="offer-empty">Diesem Angebot sind noch keine Rechnungen zugeordnet.</p>'}<div class="offer-invoices-actions"><a class="primary" href="/belege?offer_id=${o.id}">Neue Rechnung zuordnen</a></div>`;
    invoicesFlow.open();
  }

  function renderEditorExtras(o){
    $('offerEditExtras').innerHTML=notice(o);
  }
  function updateDocumentsCount(o){
    const count=(o.attachments||[]).length;
    $('offerDocumentsCount').textContent=String(count);$('offerDocumentsCount').hidden=!count;
    $('openOfferDocuments').setAttribute('aria-label',count?'Weitere Dokumente: '+count:'Weitere Dokumente');
  }
  const documentsFlow=PHBFlow.manage({dialog:'offerDocumentsDialog',forms:['offerDocumentsContent'],dismiss:['closeOfferDocuments'],isBusy:()=>offerEditBusy});
  $('openOfferDocuments').onclick=()=>{
    if(offerEditBusy||!editingOfferId)return;
    const offer=offers.find(o=>o.id===editingOfferId);
    $('offerDocumentsContent').innerHTML=attachmentSection(offer);documentsFlow.open();
  };
  function refreshEditorSection(id,selector){
    const offer=offers.find(o=>o.id===id),container=selector==='.offer-attachments'?$('offerDocumentsContent'):$('offerEditExtras'),current=container.querySelector(selector);
    updateDocumentsCount(offer);
    const template=document.createElement('template');template.innerHTML=selector==='.offer-diy-plan'?parsedPositions(offer):attachmentSection(offer);
    const next=template.content.firstElementChild;
    if(current instanceof HTMLDetailsElement&&next instanceof HTMLDetailsElement)next.open=current.open;
    if(current&&next)current.replaceWith(next);
    if(selector==='.offer-attachments')documentsFlow.snapshot();
  }
  function openOfferDetails(id){openOfferEdit(id);}
  const versionUploadFlow=PHBFlow.manage({dialog:'offerVersionUploadDialog',forms:['offerVersionUploadContent'],dismiss:['closeOfferVersionUpload']});
  const versionHistoryFlow=PHBFlow.manage({dialog:'offerVersionHistoryDialog',dismiss:['closeOfferVersionHistory'],track:false});
  $('openOfferVersionUpload').onclick=async()=>{
    if(offerEditBusy||!editingOfferId)return;
    if(editFlow.dirty()){await PHBUI.alert('Bitte deine Änderungen zuerst speichern, bevor du eine neue Version hochlädst.');return;}
    const o=offers.find(o=>o.id===editingOfferId);
    $('offerVersionUploadContent').innerHTML=versionUpload(o);
    $('offerVersionUploadContent').querySelector('details').open=true;
    versionUploadFlow.open();
  };
  $('openOfferVersionHistory').onclick=async()=>{
    if(!editingOfferId||offerEditBusy)return;
    const id=editingOfferId;
    $('offerVersionHistoryContent').textContent='Versionshistorie wird geladen …';versionHistoryFlow.open();
    await versionHistoryFlow.run(async()=>{
      const history=await request(offerUrl(id)+'/versions');
      $('offerVersionHistoryContent').innerHTML=renderHistory(history.versions);
    });
  };

  const filterReset=document.createElement('button');filterReset.type='button';filterReset.className='subtle';filterReset.textContent='Filter zurücksetzen';filters.append(filterReset);
  filterReset.onclick=()=>{$('offerCategoryFilter').value='';refreshUI();};
  function refreshUI() {
    const eligible=new Set(offers.filter(window.PHBOfferSelection.eligible).map(o=>Number(o.id)));
    for(const id of offerSumIds)if(!eligible.has(id))offerSumIds.delete(id);
    if(!eligible.size)offerSumMode=false;
    filterReset.hidden=!$('offerCategoryFilter').value;
    const drafts=offers.filter(o=>o.status==='Entwurf');
    const listed=offers.filter(o=>o.status==='Angebot');
    const accepted=offers.filter(o=>['Angenommen','Beauftragt'].includes(o.status));
    const rejected=offers.filter(o=>o.status==='Abgelehnt');
    $('offersCountDraft').textContent=String(drafts.length+versionDrafts.length);
    $('offersCountListed').textContent=String(listed.length);
    $('offersCountAccepted').textContent=String(accepted.length);
    $('offersAcceptedTotal').textContent=fmt(offerPaymentTotals?.agreed??accepted.reduce((sum,o)=>sum+Number(o.agreed_gross??o.gross??0),0));
    $('offersPaidTotal').textContent=offerPaymentTotals?fmt(offerPaymentTotals.paid):'–';
    $('offersOpenTotal').textContent=offerPaymentTotals?fmt(offerPaymentTotals.open):'–';
    $('offersCountRejected').textContent=String(rejected.length);
    $('offersDraftBadge').textContent=(drafts.length+versionDrafts.length)?`(${drafts.length+versionDrafts.length})`:'';
    const draftCount=drafts.length+versionDrafts.length;
    $('openOfferDrafts').hidden=draftCount===0;
    $('offerDraftTriggerCount').textContent=String(draftCount);
    reviewRecoveries.forEach(item=>item?.dispose());reviewRecoveries=[];
    $('offerDrafts').innerHTML=(drafts.length||versionDrafts.length) ? [...drafts.map(renderDraft),...versionDrafts.map(renderVersionDraft)].join('') : '<p class="offer-empty">Keine offenen PDF-Entwürfe. Neue PDF-Dateien kannst du oben hochladen.</p>';
    $('offerDrafts').querySelectorAll('form[data-review],form[data-version-review]').forEach(form=>{
      checkPositions(form);const id=Number(form.dataset.review||(form.dataset.versionReview||'').split(':')[0]);const row=offers.find(item=>item.id===id);
      reviewRecoveries.push(window.PHBState?.bind(form,'offer:'+id+':'+(row?.created_at||'')+':review:'+(form.dataset.versionReview||''),{
        read:()=>({...window.PHBState.fields(form),__positions:[...form.querySelectorAll('[data-position-row]')].map(row=>({id:row.dataset.positionId?Number(row.dataset.positionId):undefined,...Object.fromEntries([...row.querySelectorAll('[data-position-field]')].map(field=>[field.dataset.positionField,field.type==='checkbox'?field.checked:field.value]))}))}),
        apply:value=>{const list=form.querySelector('[data-position-list]');if(list&&value.__positions)list.innerHTML=value.__positions.map((row,index)=>positionCard(row,index,false)).join('');PHBUI.currency.bind(form);window.PHBState.apply(form,value);checkPositions(form);}
      }));
    });
    const first=drafts.find(o=>o.document_id)||versionDrafts.find(v=>v.document_id);
    if(first && (!currentPreviewDocument ||
        !(drafts.some(o=>o.document_id===currentPreviewDocument)||versionDrafts.some(v=>v.document_id===currentPreviewDocument))))
      showOfferPreview(first.document_id);
    if(!first)showOfferPreview(null);
    const filter=$('offerCategoryFilter'), prev=filter.value;
    filter.innerHTML=option('','Alle Kategorien',prev)+categories.map(c=>option(c,c,prev)).join('');
    filter.value=categories.includes(prev)?prev:'';
    const visible=offers.filter(o=>o.status!=='Entwurf'&&o.status!=='Abgelehnt'&&(!filter.value||o.category===filter.value));
    visible.sort(compareOffers);
    $('offerList').innerHTML=visible.length ? visible.map(renderListed).join('') : '<p class="offer-empty">Noch keine Angebote in der Liste. Du kannst oben manuell ein Angebot anlegen oder ein PDF hochladen und prüfen.</p>';
    $('rejectedOfferList').innerHTML=rejected.length?rejected.sort(compareOffers).map(renderListed).join(''):'<p class="offer-empty">Keine abgelehnten Angebote.</p>';
    updateOfferSelection();
    if ($('aiOfferChoices')) {
      const previous=new Set([...$('aiOfferChoices').querySelectorAll('input:checked')].map(x=>Number(x.value)));
      $('aiOfferChoices').innerHTML=visible.map(o=>`<label><input type="checkbox" name="ai-compare" value="${o.id}" ${previous.has(o.id)?'checked':''}><span>${esc(o.vendor)} · ${esc(o.category)} · ${fmt(o.gross)}</span></label>`).join('')||'<p class="offer-empty">Mindestens zwei geprüfte Angebote benötigt.</p>';
      updateAICompareSelection();
    }

    const cat=$('offerManualCategory'), oldcat=cat.value;
    cat.innerHTML=categoryOptions(categories.includes(oldcat)?oldcat:'Sonstiges');
    const bud=$('offerManualBudget'), oldbudget=bud.value;
    bud.innerHTML=budgetOptions(oldbudget);
    const company=$('offerManualContractor'), oldcompany=company.value;
    company.innerHTML=companyOptions(oldcompany,'');
  }

  async function request(url,{method='GET',data=null,formData=null,ai=false}={}) {
    const opts={method};
    if (ai)opts.headers={'X-PHB-AI':'1'};
    if (formData) opts.body=formData;
    else if (data!==null) {opts.headers={...(opts.headers||{}),'Content-Type':'application/json'};opts.body=JSON.stringify(data)}
    const resp=await fetch(url,opts);
    let body;
    try {body=await resp.json()} catch {throw Error('Der Server hat keine gültige Antwort gesendet.')} 
    if (!resp.ok) throw Object.assign(Error(body.error||'Aktion fehlgeschlagen.'),{details:body});
    return body;
  }
  async function reload() {
    const [o,c] = await Promise.all([request('/api/offers'),request('/api/costs')]);
    offerPaymentTotals=o.payment_totals||null;
    offers=o.offers||[]; categories=o.categories||[]; contractors=c.contractors||[]; versionDrafts=o.draft_versions||[];
    budgets=(c.budget_lines||[]).filter(b=>b.active&&!b.is_group);
    refreshUI();
  }
  const readForm=form=>{
    const fields=Object.fromEntries(new FormData(form).entries());
    for(const key of ['issued','expires'])if(key in fields){
      const iso=window.PHBOfferDates.iso(fields[key]);
      if(iso===null)throw Error('Bitte ein gültiges Datum für '+(key==='issued'?'das Angebot':'„Gültig bis“')+' eingeben.');
      fields[key]=iso;
    }
    for(const key of ['gross','net','vat']){
      if(fields[key]==null||fields[key]==='')continue;
      const value=PHBUI.currency.parse(fields[key]);
      if(!Number.isFinite(value))throw Error('Bitte einen gültigen Euro-Betrag eingeben: '+key);
      fields[key]=String(value);
    }
    return fields;
  };
  function inform(id,message,isError=false) {
    const node=$(id); if(!node)return;
    node.textContent=message;node.classList.toggle('offer-error',isError);
  }
  async function update(id,payload) {await request(offerUrl(id)+'/draft',{method:'PATCH',data:payload})}
  async function changeStatus(id,status) {await request(offerUrl(id),{method:'PATCH',data:{status}});await reload()}
  function switchMethod(which) {
    if(offerUploading)return;
    const isPdf=which==='pdf';
    $('offerImportForm').hidden=!isPdf; $('offerManualForm').hidden=isPdf;
    $('offerMethodPdf').classList.toggle('is-selected',isPdf);
    $('offerMethodManual').classList.toggle('is-selected',!isPdf);
    $('offerMethodPdf').setAttribute('aria-pressed',String(isPdf));
    $('offerMethodManual').setAttribute('aria-pressed',String(!isPdf));
  }
  $('offerMethodPdf').addEventListener('click',()=>switchMethod('pdf'));
  $('offerMethodManual').addEventListener('click',()=>switchMethod('manual'));
  $('offerCategoryFilter').addEventListener('change',refreshUI);
  window.PHBPageRefresh=async()=>{await reload();if(offerPageId&&(!editDialog.open||!editFlow.dirty()))activateOffer();};
  const aiAppend=form=>{
    const data=new FormData(form);
    if(data.get('analysis_mode')==='ai'){
      const settings=window.PHBAI?.selection();
      if(!settings)throw Error('ChatGPT ist nicht verbunden.');
      data.set('model',settings.model);
      data.set('plan_only','true');
    }
    return data;
  };
  $('offerImportForm').addEventListener('submit',async event=>{
    event.preventDefault(); const form=event.currentTarget;
    if(offerUploading)return;
    offerUploading=true;
    const submit=form.querySelector('button[type=submit]');submit.disabled=true;
    inform('offerImportStatus',form.elements.analysis_mode.value==='ai'?'PDF wird mit ChatGPT analysiert …':'PDF wird lokal analysiert …');
    try {
      const mode=form.elements.analysis_mode.value;
      let model='';
      if(mode==='ai')model=window.PHBAI?.selection()?.model||'';
      const files=form.elements.files.files;
      const result=await window.PHBImports.run({
        form,kind:'offers',files,analysisMode:mode,model
      });
      form.reset();
      workflowFlow.finish();
      if(result.background)await reload();else window.PHBImports.review(result.jobs);
    } catch(err) {inform('offerImportStatus','Fehler: '+err.message,true)}
    finally{offerUploading=false;window.PHBImports.release(submit);}
  });
  $('offerManualForm').addEventListener('submit',async event=>{
    event.preventDefault();if(offerUploading)return;const form=event.currentTarget;
    offerUploading=true;const submit=form.querySelector('button[type=submit]');submit.disabled=true;
    inform('offerManualStatus','Angebot wird gespeichert …');
    try {
      offerManualRecovery?.saving();
      const values=readForm(form),file=form.elements.namedItem('file').files[0];
      if(file){
        const data=new FormData();for(const [key,value] of Object.entries(values))if(key!=='file')data.set(key,value??'');data.set('file',file);
        await request('/api/offers/manual',{method:'POST',formData:data});
      }else{delete values.file;await request('/api/offers/manual',{method:'POST',data:values});}
      form.reset();offerManualRecovery?.saved();await reload();workflowFlow.snapshot();
      inform('offerManualStatus','Angebot gespeichert. Es wird erst mit deiner Annahme beauftragt.');
    } catch(err) {offerManualRecovery?.failed();inform('offerManualStatus','Fehler: '+err.message,true)}
    finally{offerUploading=false;submit.disabled=false;}
  });
  let companyTarget=null,companyCreating=false;
  const companyDialog=$('offerCompanyDialog');
  function openCompanyDialog(select){
    companyTarget=select;
    const recognized=select.dataset.recognizedName||'';
    $('offerCompanyForm').reset();
    $('offerCompanyName').value=recognized;
    $('offerCompanyTrade').value=select.closest('form')?.elements.namedItem('category')?.value||'';
    $('offerCompanyHint').textContent=recognized
      ? `„${recognized}“ ist noch nicht mit den Stammdaten verknüpft. Soll diese Firma jetzt angelegt und dem Angebot zugeordnet werden?`
      : 'Es wurde keine Firma erkannt. Du kannst abbrechen und eine vorhandene Firma auswählen oder jetzt eine neue Firma anlegen.';
    $('offerCompanyStatus').textContent='';
    companyDialog.showModal();
    $('offerCompanyName').focus();
  }
  document.addEventListener('change',event=>{
    const select=event.target.closest('[data-offer-company]');
    if(!select)return;
    if(select.value==='__new__'){
      select.value='';
      openCompanyDialog(select);
    }
  });
  $('cancelOfferCompany').addEventListener('click',()=>{if(!companyCreating)companyDialog.close();});
  companyDialog.addEventListener('cancel',event=>{if(companyCreating)event.preventDefault();});
  $('offerCompanyForm').addEventListener('submit',async event=>{
    event.preventDefault();if(companyCreating||!companyTarget)return;
    companyCreating=true;
    const submit=event.currentTarget.querySelector('button[type=submit]');submit.disabled=true;
    $('offerCompanyStatus').textContent='Firma wird angelegt …';
    try{
      const data=Object.fromEntries(new FormData(event.currentTarget).entries());
      const existing=contractors.find(c=>c.name.trim().localeCompare(data.name.trim(),'de',{sensitivity:'accent'})===0);
      const result=existing?{contractor:existing}:await request('/api/contractors',{method:'POST',data});
      contractors=contractors.filter(c=>Number(c.id)!==Number(result.contractor.id));
      contractors.push(result.contractor);
      const target=companyTarget;
      document.querySelectorAll('[data-offer-company]').forEach(select=>{
        const selected=select===target?result.contractor.id:select.value;
        select.innerHTML=companyOptions(selected,select.dataset.recognizedName||'');
        select.value=String(selected);
      });
      companyDialog.close();companyTarget=null;
    }catch(error){$('offerCompanyStatus').textContent='Fehler: '+error.message;}
    finally{companyCreating=false;submit.disabled=false;}
  });
  document.addEventListener('click',async e=>{
    const add=e.target.closest('[data-position-add]');
    if(add){
      const editor=add.closest('[data-positions-editor]');
      resetPositionFilters(editor);const list=editor.querySelector('[data-position-list]');
      list.insertAdjacentHTML('beforeend',positionCard({},list.children.length,true));
      list.lastElementChild.querySelector('[data-position-field="description"]').focus();
      checkPositions(add.closest('form'));
      return;
    }
    const remove=e.target.closest('[data-position-remove]');
    if(remove){
      if(remove.closest('form').id==='offerPositionsForm'&&remove.closest('form').querySelectorAll('[data-position-row]').length<=1){await PHBUI.alert('Mindestens eine Position muss erhalten bleiben.');return;}
      if(!await PHBUI.confirm('Diese Einzelposition entfernen? Die Änderung wird erst beim Speichern wirksam.'))return;
      const form=remove.closest('form');remove.closest('[data-position-row]').remove();checkPositions(form);
      return;
    }
    const calculate=e.target.closest('[data-position-calculate]');
    if(calculate){
      const row=calculate.closest('[data-position-row]');
      const q=readMoney(row.querySelector('[data-position-field="quantity"]').value);
      const price=readMoney(row.querySelector('[data-position-field="unit_price"]').value);
      if(q===null||price===null||!Number.isFinite(q)||!Number.isFinite(price)){
        await PHBUI.alert('Bitte zuerst eine gültige Menge und einen gültigen Einzelpreis eingeben.');return;
      }
      const value=(Math.round((q*price+Number.EPSILON)*100)/100).toFixed(2);
      const target=row.querySelector(row.querySelector('[data-position-field="optional"]').checked
        ? '[data-position-field="optional_amount"]':'[data-position-field="net_amount"]');
      target.value=value;checkPositions(calculate.closest('form'));
    }
  });
  document.addEventListener('input',e=>{
    const form=e.target.closest('form[data-review],form[data-version-review],#offerPositionsForm');
    if(form && (e.target.closest('[data-position-row]') || ['gross','net','vat'].includes(e.target.name)))checkPositions(form);
  });
  document.addEventListener('change',e=>{
    const form=e.target.closest('form[data-review],form[data-version-review],#offerPositionsForm');
    if(form && e.target.closest('[data-position-row]'))checkPositions(form);
  });
  document.addEventListener('submit',async e=>{
    const form=e.target.closest('[data-review], [data-version-review]');if(!form)return;
    e.preventDefault();
    try {
      if(form.dataset.versionReview){const [id,v]=form.dataset.versionReview.split(':');await request(offerUrl(id)+'/versions/'+v+'/draft',{method:'PATCH',data:collectDraft(form)});}
      else await update(form.dataset.review,collectDraft(form));
      window.PHBState?.binding(form)?.saved();await reload();
    }
    catch(err){window.PHBState?.binding(form)?.failed();await PHBUI.alert(err.message)}
  });
  document.addEventListener('submit',async e=>{
    const form=e.target.closest('form[data-version-upload]');if(!form)return;
    e.preventDefault();
    const id=form.dataset.versionUpload;
    const status=form.querySelector('[data-version-upload-status]');
    const button=form.querySelector('button[type="submit"]');
    button.disabled=true; status.textContent='Neue Version wird in die Warteschlange gestellt …';
    try{
      const mode=form.elements.analysis_mode.value;
      const model=mode==='ai'?window.PHBAI?.selection()?.model||'':'';
      const result=await window.PHBImports.run({
        form,kind:'versions',files:form.elements.file.files,analysisMode:mode,
        model,fields:{offer_id:String(id)}
      });
      form.reset();
      versionUploadFlow.finish();
      if(editDialog.open)editFlow.finish();
      status.textContent=result.background?'Analyse läuft in der Warteschlange.':'PDF analysiert.';
      if(result.background){
        if(workflow.open)workflowFlow.finish();
        if(detailsDialog.open)detailsFlow.finish();
        const disclosure=form.closest('details');if(disclosure)disclosure.open=false;
      }
      else window.PHBImports.review(result.jobs);
    }catch(err){status.textContent='Fehler: '+err.message;}
    finally{window.PHBImports.release(button);}
  });
  async function detailsAction(button, callback){
    if(offerEditBusy)return;
    const metadataDirty=PHBFlow.signature($('offerEditForm'))!==editMetadataBaseline;
    const inDocuments=Boolean(button.closest('#offerDocumentsDialog'));
    const path=offerUrl(editingOfferId),previous=window.PHBRequests?.version(button.closest('form'),path)||window.PHBRequests?.version(button.closest('dialog'),path);
    const controls=[...editDialog.querySelectorAll('input,select,textarea,button'),...$('offerDocumentsDialog').querySelectorAll('input,select,textarea,button')],disabled=controls.map(node=>node.disabled);
    offerEditBusy=true;editFlow.setBusy(true);documentsFlow.setBusy(true);controls.forEach(node=>node.disabled=true);
    try{await callback();
      for(const node of [editDialog,$('offerEditForm'),...$('offerEditExtras').querySelectorAll('form')])window.PHBRequests?.acknowledge(node,path,previous);
      if(!metadataDirty&&!inDocuments)editFlow.snapshot();
    }
    catch(error){await PHBUI.alert(error.message);}
    finally{offerEditBusy=false;editFlow.setBusy(false);documentsFlow.setBusy(false);controls.forEach((node,index)=>node.disabled=disabled[index]);}
  }
  document.addEventListener('change',event=>{
    const form=event.target.closest('form[data-offer-diy]');if(!form)return;
    const offer=offers.find(o=>o.id===Number(form.dataset.offerDiy));
    const checked=new Set([...form.querySelectorAll('[data-diy-position]:checked')].map(input=>Number(input.value)));
    form.querySelector('[data-diy-summary]').innerHTML=diySummary(diyPreview(offer,offer.positions.map(p=>({...p,own_work:checked.has(p.id)}))));
  });
  document.addEventListener('submit',async event=>{
    const form=event.target;if(!form.matches('form[data-offer-diy],form[data-offer-attachments]'))return;
    event.preventDefault();if(offerEditBusy)return;
    const id=Number(form.dataset.offerDiy||form.dataset.offerAttachments),button=form.querySelector('button[type=submit]');
    const selected=[...form.querySelectorAll('[data-diy-position]:checked')].map(input=>Number(input.value));
    const files=[...(form.querySelector('input[type=file]')?.files||[])];
    await detailsAction(button,async()=>{
      if(form.dataset.offerDiy)await request(offerUrl(id)+'/diy',{method:'PATCH',data:{position_ids:selected}});
      else for(const file of files){const payload=new FormData();payload.set('file',file);await request(offerUrl(id)+'/attachments',{method:'POST',formData:payload});}
      await reload();refreshEditorSection(id,form.dataset.offerDiy?'.offer-diy-plan':'.offer-attachments');
    });
  });
  document.addEventListener('click',async event=>{
    const button=event.target.closest('[data-attachment-delete]');if(!button||offerEditBusy)return;
    if(!await PHBUI.confirm('Diesen zusätzlichen Anhang endgültig löschen?'))return;
    const [id,documentId]=button.dataset.attachmentDelete.split(':').map(Number);
    await detailsAction(button,async()=>{await request(offerUrl(id)+'/attachments/'+documentId,{method:'DELETE'});await reload();refreshEditorSection(id,'.offer-attachments');});
  });
  document.addEventListener('toggle',async e=>{
    const details=e.target;
    if(!details.matches?.('[data-version-history]')||!details.open)return;
    const id=details.dataset.versionHistory;
    const content=details.querySelector('[data-version-content]');
    try{
      const history=await request(offerUrl(id)+'/versions');
      content.innerHTML=renderHistory(history.versions);
    }catch(err){content.textContent='Versionshistorie konnte nicht geladen werden: '+err.message;}
  },true);
  document.addEventListener('click',async e=>{
    const button=e.target.closest('[data-version-activate], [data-version-discard]');if(!button)return;
    const activation=Boolean(button.dataset.versionActivate);
    const [id,v]=(button.dataset.versionActivate||button.dataset.versionDiscard).split(':');
    try{
      if(activation){
        const form=button.closest('form');if(!form.reportValidity())return;
        const review=checkPositions(form);
        if(review.warning&&!await PHBUI.confirm('Die Positionen sind möglicherweise unvollständig. Version dennoch als aktuell übernehmen?'))return;
        const active=offers.find(o=>String(o.id)===id);
        const isAccepted=['Angenommen','Beauftragt'].includes(active?.status);
        const prompt=isAccepted
          ? 'Neue PDF-Version verbindlich übernehmen? Die Angebotssumme des angenommenen Auftrags wird angepasst. Alle bisherigen Rechnungen bleiben mit diesem Angebot verknüpft.'
          : 'Diese geprüfte Version als aktuelles Angebot übernehmen? Die alte Version bleibt in der Historie erhalten.';
        if(!await PHBUI.confirm(prompt))return;
        await request(offerUrl(id)+'/versions/'+v+'/draft',{method:'PATCH',data:collectDraft(form)});
        await request(offerUrl(id)+'/versions/'+v+'/activate',{method:'POST'});
      }else{
        if(!await PHBUI.confirm('Versionsentwurf verwerfen? Das PDF bleibt als historischer Nachweis gespeichert.'))return;
        await request(offerUrl(id)+'/versions/'+v+'/discard',{method:'POST'});
        if(button.closest('#offerDrafts'))workflowFlow.finish();
      }
      await reload();
      await window.PHBImports?.refresh();
    }catch(err){await PHBUI.alert(err.message)}
  });
  document.addEventListener('click',event=>{
    const toggle=event.target.closest('[data-offer-details]');
    if(!toggle||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey||event.button!==0)return;
    event.preventDefault();
    if(offerSumMode){
      const id=Number(toggle.dataset.offerDetails);
      if(offerSumIds.has(id))offerSumIds.delete(id);else offerSumIds.add(id);
      updateOfferSelection();return;
    }
    openOfferDetails(Number(toggle.dataset.offerDetails));
  });
  document.addEventListener('click',async e=>{
    const button=e.target.closest('button[data-offer-promote],button[data-offer-accept],button[data-offer-reject],button[data-offer-relist],button[data-offer-edit],button[data-offer-delete],button[data-offer-invoices],button[data-offer-payment-completed]');
    if(!button)return;
    const dataset=button.dataset;
    const key=Object.keys(dataset).find(k=>k.startsWith('offer'));
    const id=dataset[key];
    try {
      if(key==='offerPaymentCompleted'){
        if(button.disabled)return;
        button.disabled=true;
        try{
          const offer=offers.find(o=>Number(o.id)===Number(id));
          if(!offer)return;
          const completed=!offer.payment_completed;
          const unpaid=(offer.billing?.invoices||[]).filter(r=>Number(r.counted)-Number(r.paid)>0.01).length;
          const message=completed
            ? 'Angebot als vollständig bezahlt markieren? Auftragssumme: '+fmt(offer.agreed_gross??offer.gross)+'. Erfasste Zahlungen: '+fmt(offer.billing?.paid??0)+'. Der rechnerische Rest dieses Angebots wird auf 0 gesetzt. Rechnungen und Finanzierungsbuchungen bleiben unverändert.'+(unpaid?' Achtung: '+unpaid+' zugeordnete Rechnungen sind noch nicht vollständig bezahlt.':'')
            : 'Zahlungsabschluss zurücknehmen? Der offene Betrag wird wieder aus Auftragssumme und erfassten Rechnungszahlungen berechnet.';
          if(!await PHBUI.confirm(message))return;
          await request(offerUrl(id)+'/payment-completion',{method:'POST',data:{completed,confirm:true}});
          await reload();
        }finally{button.disabled=false;}
        return;
      }
      if(key==='offerEdit'){
        openOfferEdit(Number(id));
        return;
      }
      if(key==='offerInvoices'){
        openOfferInvoices(Number(id));
        return;
      }
      if(key==='offerPromote'){
        const form=button.closest('form');
        if(!form.reportValidity())return;
        const checked=checkPositions(form);
        if(checked.warning && !await PHBUI.confirm('Einige Positionsbeträge fehlen oder die Positionssumme weicht von der Angebotssumme ab. Trotzdem als geprüft in die Liste übernehmen?'))return;
        await update(id,collectDraft(form));window.PHBState?.binding(form)?.saved();await changeStatus(id,'Angebot');
        workflowFlow.finish();
      }
      if(key==='offerAccept'){
        openOfferAcceptance(Number(id));
        return;
      }
      if(key==='offerReject') await changeStatus(id,'Abgelehnt');
      if(key==='offerRelist') await changeStatus(id,'Angebot');

      if(key==='offerDelete'){
        if(button.disabled)return;
        button.disabled=true;
        try{
          if(!await PHBUI.confirm('Angebot einschließlich Originaldateien, Versionen und Einzelpositionen dauerhaft löschen? Diese Aktion kann nicht rückgängig gemacht werden.'))return;
          const deletingDraft=Boolean(button.closest('#offerDrafts'));
          await request(offerUrl(id),{method:'DELETE'});
          if(deletingDraft)workflowFlow.finish();
          await reload();
          await window.PHBImports?.refresh();
        }finally{button.disabled=false;}
      }
    } catch(err) {await PHBUI.alert(err.message)}
  });
  $('aiOfferChoices')?.addEventListener('change',()=>{
    $('aiCompareResult').hidden=true;
    inform('aiCompareStatus','');
    updateAICompareSelection();
  });
  $('aiCompareOffers')?.addEventListener('click',async()=>{
    if(comparingOffers)return;
    const checked=[...$('aiOfferChoices').querySelectorAll('input:checked')].map(x=>Number(x.value));
    const status=$('aiCompareStatus'),output=$('aiCompareResult');
    comparingOffers=true;
    updateAICompareSelection();
    output.hidden=true;
    try{
      if(checked.length<2||checked.length>8)throw Error('Bitte zwischen 2 und 8 Angebote auswählen.');
      const permission=window.PHBAI?.selection();
      if(!permission)throw Error('Bitte ChatGPT verbinden.');
      inform('aiCompareStatus','Angebote werden verglichen …');
      const result=await request('/api/ai/offers/compare',{method:'POST',ai:true,
          data:{...permission,offer_ids:checked}});
      output.textContent=result.analysis;
      output.hidden=false;
      inform('aiCompareStatus','KI-Vorschlag – Angaben anhand der Originalangebote prüfen.');
    }catch(e){
      inform('aiCompareStatus',e.message,true);
    }finally{
      comparingOffers=false;
      updateAICompareSelection();
    }
  });
  document.addEventListener('phb-import-updated',event=>{
    if(['offers','versions'].includes(event.detail.kind)&&!workflow.open)reload().catch(()=>{});
  });
  function activateOffer(){
    if(offerPageId){
      if(offers.some(o=>o.id===offerPageId)){if(!editDialog.open||!editFlow.dirty())openOfferEdit(offerPageId);}
      else if($('offerPageStatus')){const status=$('offerPageStatus');status.hidden=false;status.textContent='Dieses Angebot wurde nicht gefunden oder gehört zu einem anderen Projekt. ';const back=document.createElement('button');back.className='mini';back.textContent='Zurück zu Angeboten';back.onclick=backToOffers;status.append(back);}
      return;
    }
    const linkedOfferId=Number(new URLSearchParams(location.search).get('offer_id'));
    if(linkedOfferId>0&&!detailsDialog.open){
      requestAnimationFrame(()=>openOfferDetails(linkedOfferId));
    }
    const draftId=Number(new URLSearchParams(location.search).get('offer_draft'));
    if(!draftId)return;
    const isKnown=offers.some(o=>o.id===draftId&&o.status==='Entwurf')||
      versionDrafts.some(v=>v.id===draftId||v.offer_id===draftId);
    if(isKnown){
      openWorkflow(true);
      requestAnimationFrame(()=>$('offerDrafts').querySelector('[data-offer-card="'+draftId+'"],[data-version-card^="'+draftId+':"]')?.scrollIntoView({block:'nearest'}));
    }
  }
  window.PHBPageActivate=activateOffer;
  reload().then(activateOffer).catch(error=>{
    if($('offerPageStatus')){$('offerPageStatus').hidden=false;$('offerPageStatus').textContent='Angebot konnte nicht geladen werden: '+error.message;}
    $('offerList').textContent='Angebote konnten nicht geladen werden: '+error.message;
    $('offerDrafts').textContent='Verbindung zur Angebotsverwaltung fehlgeschlagen.';
  });
})();
