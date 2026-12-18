const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const assert=require('node:assert/strict');
const {skipProjectTour}=require('./browser_helpers.cjs');
const base=process.env.PHB_TEST_URL;
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 const page=await browser.newPage({locale:'de-DE',viewport:{width:1440,height:1000}}),errors=[];page.on('pageerror',error=>errors.push(error.message));
 try{
  const owner=(await(await page.request.post(base+'/api/projects',{data:{title:'Projektunterlagen prüfen'}})).json()).project.id,headers={'X-PHB-Project':String(owner)},workspace=base+'/p/'+owner;
  await skipProjectTour(page.request,base,owner);
  async function docs(){const response=await page.request.get(base+'/api/project-documents',{headers});assert(response.ok(),await response.text());return (await response.json()).documents;}
  const names=['Zulassung','Grundriss 10','Grundriss 2','Baugenehmigung','Elektroplan','Protokoll','Sehr langer Titel einer wichtigen Planunterlage für die Sanierung des gesamten Hauses'];
  for(const [i,title] of names.entries()){
   const response=await page.request.post(base+'/api/project-documents',{headers,multipart:{title,category:i===0?'Genehmigung':'Bauplan',area:i===4?'Elektrik':'Allgemein',status:i===5?'Überholt':'Aktuell',description:'Beschreibung '+title,tags:'Planunterlage',file:{name:'Plan-'+i+'.txt',mimeType:'text/plain',buffer:Buffer.from('Inhalt der Projektunterlage '+i)}}});assert(response.ok(),await response.text());
  }
  const receipt=await page.request.post(base+'/api/receipts',{headers,multipart:{analysis_mode:'none',file:{name:'Globaler-Beleg.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\nGlobaler Beleg')}}});assert(receipt.ok(),await receipt.text());
  const before=await docs();await page.goto(workspace+'/projektunterlagen');
  await expect(page.getByRole('heading',{name:'Projektunterlagen',exact:true})).toBeVisible();
  const navigation=await page.locator('#app-navigation').getByRole('link').allTextContents();assert(navigation.findIndex(name=>name==='Unterlagen')>=0&&navigation.findIndex(name=>name==='Unterlagen')<navigation.findIndex(name=>name==='Kalender'));
  const cards=page.locator('.project-document-card');await expect(cards).toHaveCount(7);
  assert.deepEqual(await docs(),before,'New view must use the same records without moving or duplicating documents');
  assert(await cards.evaluateAll(cards=>cards.every(card=>card.getBoundingClientRect().height===190&&card.scrollHeight<=card.clientHeight)));
  assert(await cards.evaluateAll(cards=>cards.filter(card=>Math.abs(card.getBoundingClientRect().top-cards[0].getBoundingClientRect().top)<2).length>=4));
  const sort=page.getByRole('textbox',{name:'Sortierung',exact:true});await sort.click();await page.getByRole('option',{name:'A–Z',exact:true}).click();await expect(cards.first()).toContainText('Baugenehmigung');
  await page.getByRole('textbox',{name:'Projektunterlagen suchen',exact:true}).fill('Grundriss');await expect(cards).toHaveCount(2);await expect(cards.first()).toContainText('Grundriss 2');await page.getByRole('textbox',{name:'Projektunterlagen suchen',exact:true}).fill('');
  const category=page.getByRole('textbox',{name:'Kategorie',exact:true});await category.click();await page.getByRole('option',{name:'Genehmigung',exact:true}).click();await expect(cards).toHaveCount(1);await expect(cards).toContainText('Zulassung');await category.locator('..').locator('button').click();
  const area=page.getByRole('textbox',{name:'Bereich',exact:true});await area.click();await page.getByRole('option',{name:'Elektrik',exact:true}).click();await expect(cards).toHaveCount(1);await expect(cards).toContainText('Elektroplan');await area.locator('..').locator('button').click();
  await expect(page.getByRole('textbox',{name:'Dokumentstatus',exact:true})).toHaveCount(0);await expect(cards.first()).toContainText('V1');
  await expect(cards.first().getByRole('link',{name:'Dokument ansehen',exact:true})).toHaveAttribute('href',new RegExp('project_id='+owner));
  await cards.first().click({position:{x:5,y:5}});const editor=page.getByRole('dialog',{name:'Dokument pflegen',exact:true});await expect(editor).toBeVisible();await editor.getByRole('textbox',{name:'Titel',exact:true}).fill('Baugenehmigung aktualisiert');await editor.getByRole('button',{name:'Speichern',exact:true}).click();await expect(editor).toBeHidden();await expect(cards.first()).toContainText('Baugenehmigung aktualisiert');
  await page.getByRole('button',{name:'Dokumente hochladen',exact:true}).click();const upload=page.getByRole('dialog',{name:'Dokumente hochladen',exact:true});await upload.locator('input[type=file]').setInputFiles({name:'Neue-Unterlage.txt',mimeType:'text/plain',buffer:Buffer.from('Neue Unterlage aus der Kachelansicht')});await upload.getByRole('button',{name:'Dateien einlesen',exact:true}).click();await expect(editor).toBeVisible();await expect(page).toHaveURL(new RegExp('/projektunterlagen\\?document_id='));await editor.getByRole('button',{name:'Speichern',exact:true}).click();await expect(editor).toBeHidden();await expect(page).toHaveURL(workspace+'/projektunterlagen');await expect(cards).toHaveCount(8);
  for(const mode of ['light','dark']){await page.evaluate(mode=>localStorage.setItem('mantine-color-scheme-value',mode),mode);await page.reload();await expect(cards).toHaveCount(8);await page.locator('.collection-content').screenshot({path:'/tmp/phb-project-documents-'+mode+'.png'});}
  await page.setViewportSize({width:390,height:844});await expect(cards.first()).toBeVisible();await expect.poll(()=>page.locator('html').evaluate(node=>node.scrollWidth<=innerWidth+1)).toBe(true);assert(await page.locator('.project-document-toolbar .mantine-Select-root').evaluateAll(nodes=>Math.abs(nodes[0].getBoundingClientRect().top-nodes[1].getBoundingClientRect().top)<2&&nodes[2].getBoundingClientRect().top>nodes[0].getBoundingClientRect().top));await page.screenshot({path:'/tmp/phb-project-documents-mobile.png'});await page.setViewportSize({width:1440,height:1000});
  await page.getByRole('link',{name:'Dokumente',exact:true}).click();await expect(page.getByRole('tab',{name:'Projektunterlagen',exact:true})).toBeVisible();await expect(page.locator('.project-document-card')).toHaveCount(0);await expect(page.getByText('Baugenehmigung aktualisiert',{exact:true})).toBeVisible();await page.getByRole('tab',{name:'Angebote, Rechnungen & Kreditunterlagen',exact:true}).click();await expect(page.getByText('Globaler-Beleg.pdf',{exact:true}).first()).toBeVisible();
  await page.getByRole('link',{name:'Projektunterlagen',exact:true}).click();await expect(cards).toHaveCount(8);await expect(sort).toHaveValue('A–Z');
  await page.goto(base+'/projektunterlagen?_classic=1&project_id='+owner);await expect(page.locator('body')).toHaveClass(/phb-project-document-cards/);await expect(page.locator('#docList .docs-item')).toHaveCount(8);await expect(page.locator('#fachunterlagen')).toBeHidden();await page.locator('#docSort').selectOption('az');await expect(page.locator('#docList .docs-item').first()).toContainText('Baugenehmigung aktualisiert');
  const other=(await(await page.request.post(base+'/api/projects',{data:{title:'Leeres Projekt'}})).json()).project.id;await page.goto(base+'/p/'+other+'/projektunterlagen');await expect(page.locator('.project-document-card')).toHaveCount(0);await expect(page.getByText('Keine passenden Projektunterlagen.',{exact:true})).toBeVisible();
  assert.deepEqual(errors,[]);console.log('PASS sidebar placement, compact document cards, shared preserved records, search/category/area/sort, editing/upload/deep links, unchanged full library, themes/mobile, classic fallback and project isolation.');
 }catch(error){await page.screenshot({path:'/tmp/phb-project-documents-failure.png'});throw error;}
 finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
