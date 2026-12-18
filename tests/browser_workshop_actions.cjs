/* Disposable project: workshop records and self-work plans save, archive and delete, checked against the API. */
const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const {skipProjectTour}=require('./browser_helpers.cjs');
const assert=require('node:assert/strict');
const base=process.env.PHB_TEST_URL;
if(!base)throw Error('Use dev/ui_browser_smoke.py.');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  const page=await browser.newPage({locale:'de-DE',viewport:{width:1440,height:1000}}),errors=[];
  page.setDefaultTimeout(12000);
  page.on('pageerror',e=>errors.push(e.message));
  const owner=(await(await page.request.post(base+'/api/projects',{data:{title:'Werkstatt-Aktionen'}})).json()).project.id;
  await skipProjectTour(page.request,base,owner);
  const headers={'X-PHB-Project':String(owner)};
  const records=async kind=>(await(await page.request.get(base+'/api/companion',{headers})).json()).records.filter(r=>r.kind===kind);
  const confirm=()=>page.getByRole('dialog',{name:'Bitte bestätigen',exact:true}).getByRole('button',{name:'Bestätigen',exact:true}).click();

  // Construction diary: create, edit, archive, restore, delete.
  await page.goto(base+'/p/'+owner+'/projektwerkstatt?tab=journal');
  await page.getByRole('button',{name:'Hinzufügen',exact:true}).click();
  let editor=page.getByRole('dialog',{name:'Bautagebuch',exact:true});
  await editor.getByRole('textbox',{name:'Titel',exact:true}).fill('Estrich geliefert');
  await editor.getByRole('button',{name:'Speichern',exact:true}).click();await expect(editor).toBeHidden();
  await expect.poll(async()=>(await records('journal')).map(r=>r.title)).toEqual(['Estrich geliefert']);
  await page.getByRole('button',{name:'Bearbeiten',exact:true}).click();
  await editor.getByRole('textbox',{name:'Titel',exact:true}).fill('Estrich geliefert und geprüft');
  await editor.getByRole('button',{name:'Speichern',exact:true}).click();await expect(editor).toBeHidden();
  await expect.poll(async()=>(await records('journal'))[0].title).toBe('Estrich geliefert und geprüft');
  await page.getByRole('button',{name:'Archivieren',exact:true}).click();
  await expect.poll(async()=>(await records('journal'))[0].status).toBe('Archiviert');
  await page.getByRole('checkbox',{name:'Archiv',exact:true}).check();
  await page.getByRole('button',{name:'Wiederherstellen',exact:true}).click();
  await expect.poll(async()=>(await records('journal'))[0].status).not.toBe('Archiviert');
  await page.getByRole('checkbox',{name:'Archiv',exact:true}).uncheck();
  await page.getByRole('button',{name:'Löschen: Estrich geliefert und geprüft',exact:true}).click();await confirm();
  await expect.poll(async()=>(await records('journal')).length).toBe(0);

  // Self-work: archive from the editor, then delete.
  const plan=await page.request.post(base+'/api/self-work',{headers,data:{title:'Sockelleisten',steps:[],materials:[],tools:[]}});
  assert.equal(plan.status(),201,await plan.text());const planId=(await plan.json()).plan.id;
  const stored=async()=>(await(await page.request.get(base+'/api/self-work',{headers})).json()).plans.find(p=>p.id===planId);
  await page.goto(base+'/p/'+owner+'/eigenleistungen?plan_id='+planId);
  editor=page.getByRole('dialog',{name:'Eigenleistung bearbeiten',exact:true});await expect(editor).toBeVisible();
  await editor.getByRole('button',{name:'Eigenleistung archivieren',exact:true}).click();await expect(editor).toBeHidden();
  await expect.poll(async()=>(await stored()).archived).toBe(true);
  await page.goto(base+'/p/'+owner+'/eigenleistungen?plan_id='+planId);await expect(editor).toBeVisible();
  await editor.getByRole('button',{name:'Eigenleistung löschen',exact:true}).click();await confirm();await expect(editor).toBeHidden();
  await expect.poll(async()=>await stored()).toBe(undefined);

  assert.deepEqual(errors,[]);
  console.log('PASS workshop diary create/edit/archive/restore/delete and self-work archive/delete, each confirmed by the API.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
