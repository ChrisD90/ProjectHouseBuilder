/* Recovery never books, crosses projects, reuses stale revisions, or replaces another tab's slot. */
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const entries=new Map(),storage={get length(){return entries.size},key:i=>[...entries.keys()][i],getItem:k=>entries.get(k)||null,setItem:(k,v)=>entries.set(k,v),removeItem:k=>entries.delete(k)};
function instance(writer){const window={addEventListener(){},dispatchEvent(){}};const context={window,Event:class{constructor(type){this.type=type}},crypto:{randomUUID:()=>writer},localStorage:storage,location:{pathname:'/p/1/',search:''},URLSearchParams,CustomEvent:class{constructor(type,options){this.type=type;this.detail=options.detail}},Map,Set,Date,JSON};vm.runInNewContext(fs.readFileSync('static/app-state.js','utf8'),context);return window.PHBState;}
const first=instance('tab-one'),second=instance('tab-two');
const base={title:'Alt',description:'Original',revision:'current',id:7};
const a=first.save(1,'offer:7',{...base,title:'Meine Eingabe'},base);
assert.equal(first.read(2,'offer:7'),null);assert.equal(first.read(1,'offer:8'),null);
const b=second.save(1,'offer:7',{...base,description:'Andere Eingabe'},base);assert.notEqual(a.slot,b.slot);assert.equal(entries.size,2);
const clean=first.merge(a,{...base,revision:'new-revision'});assert.equal(clean.values.revision,'new-revision');assert.equal(clean.values.title,'Meine Eingabe');assert.equal(clean.conflicts.length,0);
const conflict=first.merge(a,{...base,title:'Inzwischen geändert',revision:'new-revision'});assert.equal(conflict.conflicts[0],'title');
first.remove(a.slot);assert.equal(first.read(1,'offer:7').slot,b.slot);assert.equal(first.read(1,'offer:7').values.description,'Andere Eingabe');
assert.throws(()=>first.save(1,'too-big',{body:'x'.repeat(210000)},{}));assert.equal(entries.size,1);
first.emit({project:1,path:'/api/calendar-events',method:'POST'});assert.equal(first.sequence(),1);
// Restoring marks the form so derived-field listeners (offer amounts) leave the snapshot intact.
{
 const form={dataset:{},fields:[]},seen=[];
 for(const name of ['gross','net','notes'])form.fields.push({name,type:'text',value:'',dispatchEvent(event){seen.push([name,event.type,form.dataset.phbRestoring]);}});
 form.querySelectorAll=()=>form.fields;
 first.apply(form,{gross:'119',net:'',notes:'Notiz'});
 assert.deepEqual(form.fields.map(field=>field.value),['119','','Notiz']);
 assert(seen.length===6&&seen.every(([, ,flag])=>flag==='true'));
 assert.equal(form.dataset.phbRestoring,undefined);
 form.fields[0].dispatchEvent=()=>{throw Error('listener failed');};
 assert.throws(()=>first.apply(form,{gross:'1'}));assert.equal(form.dataset.phbRestoring,undefined);
}
console.log('PASS restore marking, project/record/tab isolation, conflict detection, fresh revision preservation, explicit removal and size guard.');
