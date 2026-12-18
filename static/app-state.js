/* Shared local recovery and mutation events for native pages and embedded workflows. */
(() => {
 'use strict';if(window.PHBState)return;
 const writer=crypto.randomUUID?.()||String(Date.now())+Math.random(),prefix='phb-recovery-v1:';
 const technical=new Set(['id','revision','token','positions_token','_versions','paid_amount','__proto__','constructor','prototype']);
 const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const owner=()=>Number(window.PHBProject?.id||location.pathname.match(/^\/p\/(\d+)/)?.[1]||new URLSearchParams(location.search).get('project_id')||1);
 function namespace(project,key){return prefix+project+':'+encodeURIComponent(key)+':';}
 function read(project,key){
  const base=namespace(project,key),items=[];
  for(let i=0;i<localStorage.length;i++){
   const slot=localStorage.key(i);if(!slot?.startsWith(base))continue;
   try{const item=JSON.parse(localStorage.getItem(slot));if(item?.version===1&&item.key===key&&item.project===project&&item.values&&item.baseline&&typeof item.at==='number')items.push({...item,slot});}catch{}
  }
  return items.sort((a,b)=>b.at-a.at)[0]||null;
 }
 function save(project,key,values,baseline){
  const item={version:1,project,key,values,baseline,at:Date.now()},raw=JSON.stringify(item);
  if(raw.length>200000)throw Error('Die Eingaben sind für die lokale Sicherung zu groß. Bitte regulär speichern.');
  const slot=namespace(project,key)+writer;localStorage.setItem(slot,raw);return {...item,slot};
 }
 function remove(slot){if(slot)localStorage.removeItem(slot);}
 function merge(saved,current){
  const values={...current},conflicts=[];
  for(const [key,value] of Object.entries(saved.values)){
   if(technical.has(key)||!Object.prototype.hasOwnProperty.call(current,key)||equal(value,saved.baseline[key]))continue;
   if(!equal(current[key],saved.baseline[key])&&!equal(current[key],value))conflicts.push(key);
   values[key]=value;
  }
  return {values,conflicts};
 }
 let sequence=0;const seen=new Set();
 function notify(detail){
  if(!detail||!Number.isSafeInteger(detail.project)||typeof detail.path!=='string')return;
  if(detail.id&&seen.has(detail.id))return;
  if(detail.id){seen.add(detail.id);if(seen.size>500)seen.delete(seen.values().next().value);}
  if(detail.method==='DELETE'){
   const match=detail.path.match(/^\/api\/(offers|receipts|calendar-events|project-work|self-work|companion\/records)\/(\d+)$/);
   if(match){const family={offers:'offer',receipts:'receipt','calendar-events':'calendar','project-work':'work','self-work':'self-work','companion/records':'room'}[match[1]],key=family+':'+match[2];
    try{const slots=[];for(let i=0;i<localStorage.length;i++){const slot=localStorage.key(i);if(!slot?.startsWith(prefix+detail.project+':'))continue;const record=JSON.parse(localStorage.getItem(slot));if(record?.key===key||record?.key?.startsWith(key+':'))slots.push(slot);}slots.forEach(remove);}catch{}
   }
  }
  sequence++;window.dispatchEvent(new CustomEvent('phb-data-changed',{detail}));
 }
 function emit(detail){
  detail={...detail,id:crypto.randomUUID?.()||String(Date.now())+Math.random()};
  notify(detail);
  try{if(parent!==window)parent.PHBState?.notify(detail);}catch{}
  try{const channel=new BroadcastChannel('phb-project-changes');channel.postMessage(detail);channel.close();}catch{}
 }
 try{const channel=new BroadcastChannel('phb-project-changes');channel.onmessage=event=>notify(event.data);}catch{}
 function fields(form){
  const result={};for(const field of form.querySelectorAll('input,textarea,select')){
   if(!field.name||field.readOnly||technical.has(field.name)||['file','password','hidden','submit','button'].includes(field.type)||field.dataset.phbIgnoreDirty==='true')continue;
   if(field.type==='radio'){if(field.checked)result[field.name]=field.value;}
   else result[field.name]=field.type==='checkbox'?field.checked:field.multiple?[...field.selectedOptions].map(x=>x.value):field.value;
  }return result;
 }
 // Restored values are one consistent snapshot. While they are written, form.dataset.phbRestoring
 // tells listeners that derive fields from each other (e.g. offer amounts) not to recalculate.
 function apply(form,values){
  form.dataset.phbRestoring='true';
  try{
   for(const [name,value] of Object.entries(values))for(const field of form.querySelectorAll('input,textarea,select')){
    if(field.name!==name||field.readOnly||['file','hidden','password'].includes(field.type))continue;
    if(field.type==='checkbox')field.checked=!!value;else if(field.type==='radio')field.checked=field.value===value;
    else if(field.multiple&&Array.isArray(value))for(const option of field.options)option.selected=value.includes(option.value);
    else field.value=value??'';
    field.dispatchEvent(new Event('input',{bubbles:true}));field.dispatchEvent(new Event('change',{bubbles:true}));
   }
  }finally{delete form.dataset.phbRestoring;}
 }
 const bound=new WeakMap();
 function bind(form,key,options={}){
  if(!form)return null;bound.get(form)?.dispose();
  const project=owner(),get=options.read||(()=>fields(form)),set=options.apply||((value)=>apply(form,value));
  let baseline=get(),pending=null,own=null,timer=null,dirty=false,restoring=false;
  const box=document.createElement('div');box.className='phb-save-state';box.dataset.phbIgnoreDirty='true';
  const status=document.createElement('small');status.setAttribute('role','status');box.append(status);
  const recovery=document.createElement('div');recovery.className='phb-draft-recovery';box.append(recovery);form.prepend(box);
  function show(message){status.textContent=message;}
  function flush(){
   clearTimeout(timer);if(!dirty||restoring)return;
   try{own=save(project,key,get(),baseline);show('Ungespeichert · lokal gesichert');}
   catch(error){show('Ungespeichert · lokale Sicherung fehlgeschlagen: '+error.message);}
  }
  function changed(){dirty=!equal(get(),baseline);if(!dirty){if(own){remove(own.slot);own=null;}show('Keine offenen Änderungen');return;}show('Ungespeichert');clearTimeout(timer);timer=setTimeout(flush,650);}
  function recover(){
   recovery.replaceChildren();if(!pending)return;
   const result=merge(pending,get()),hint=document.createElement('p');hint.textContent='Ungesicherte Eingaben vom '+new Date(pending.at).toLocaleString()+' gefunden. Dateiauswahlen werden nicht mitgesichert.';recovery.append(hint);
   let confirmed=null;
   if(result.conflicts.length){const label=document.createElement('label');confirmed=document.createElement('input');confirmed.type='checkbox';label.append(confirmed,document.createTextNode(' Zwischenzeitlich geänderte Felder bewusst überschreiben: '+result.conflicts.join(', ')));recovery.append(label);}
   const restore=document.createElement('button');restore.type='button';restore.textContent='Entwurf übernehmen';restore.disabled=!!confirmed;
   confirmed?.addEventListener('change',()=>restore.disabled=!confirmed.checked);
   restore.onclick=()=>{const item=pending;pending=null;restoring=true;try{set(merge(item,get()).values);own=save(project,key,get(),baseline);remove(item.slot);}catch(error){show('Lokale Sicherung fehlgeschlagen: '+error.message);}finally{restoring=false;}recovery.replaceChildren();changed();flush();};
   const discard=document.createElement('button');discard.type='button';discard.textContent='Entwurf verwerfen';discard.onclick=()=>{remove(pending.slot);pending=null;recovery.replaceChildren();changed();};recovery.append(restore,discard);
  }
  try{pending=read(project,key);}catch(error){show('Lokale Sicherung nicht verfügbar: '+error.message);}
  if(pending&&equal(pending.values,baseline)){remove(pending.slot);pending=null;}
  recover();if(!status.textContent)show(form.dataset.phbSavedKey===key?'Gespeichert':'Keine offenen Änderungen');
  const observer=new MutationObserver(records=>{if(records.some(record=>!box.contains(record.target)&&[...record.addedNodes,...record.removedNodes].some(node=>node.nodeType===1&&(node.matches('input,textarea,select,[data-position-row]')||node.querySelector('input,textarea,select')))))changed();});
  observer.observe(form,{childList:true,subtree:true});
  form.addEventListener('input',changed);form.addEventListener('change',changed);window.addEventListener('pagehide',flush);
  const hidden=()=>{if(document.visibilityState==='hidden')flush();};document.addEventListener('visibilitychange',hidden);
  const api={
   discardOwn(){clearTimeout(timer);remove(own?.slot);own=null;dirty=false;},
   saved(){form.dataset.phbSavedKey=key;clearTimeout(timer);remove(own?.slot);own=null;dirty=false;baseline=get();recover();show('Gespeichert');},
   saving(){show('Wird gespeichert …');},failed(){flush();show('Nicht gespeichert · Eingaben bleiben erhalten');},
   dispose(){observer.disconnect();flush();clearTimeout(timer);form.removeEventListener('input',changed);form.removeEventListener('change',changed);window.removeEventListener('pagehide',flush);document.removeEventListener('visibilitychange',hidden);box.remove();},
  };bound.set(form,api);return api;
 }
 window.PHBState={read,save,remove,merge,bind,binding:form=>bound.get(form),fields,apply,notify,emit,sequence:()=>sequence,owner};
})();
