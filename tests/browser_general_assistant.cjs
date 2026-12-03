/* One focused journey; all ChatGPT requests are mocked, no real account or tokens. */
const {chromium,expect}=require('../frontend/node_modules/@playwright/test');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 const page=await browser.newPage({locale:'de-DE',viewport:{width:1440,height:1000}});
 try{
  const base=process.env.PHB_TEST_URL,errors=[];page.on('pageerror',e=>errors.push(e.message));
  const owner=(await(await page.request.post(base+'/api/projects',{data:{title:'Chatprojekt'}})).json()).project.id,headers={'X-PHB-Project':String(owner)};
  const tour=await(await page.request.get(base+'/api/project-onboarding',{headers})).json();await page.request.put(base+'/api/project-onboarding',{headers,data:{action:'skip',token:tour.token}});
  let connected=true,fail=false,requests=[];
  await page.route('**/api/ai/status',r=>r.fulfill({json:{connected,sharing:connected,credits_acknowledged:true,email:'mock@example.test'}}));
  await page.route('**/api/ai/models',r=>r.fulfill({json:{models:[{slug:'mock-model',title:'Testmodell'}]}}));
  await page.route('**/api/ai/assistant/chat',r=>{requests.push(r.request().postDataJSON());return r.fulfill(fail?{status:503,json:{error:'Simulierter Verbindungsfehler'}}:{json:{answer:'Ein Fliesenschneider und eine Zahnkelle helfen.'}})});
  await page.goto(base+'/p/'+owner+'/szenarien');await page.getByRole('button',{name:'ChatGPT fragen',exact:true}).click();
  const chat=page.getByRole('dialog',{name:'ChatGPT-Assistent',exact:true}),question=chat.getByRole('textbox',{name:'Deine Frage',exact:true});
  await expect(chat).toBeVisible();await question.fill('Welche Werkzeuge brauche ich?');await question.press('Enter');await expect(chat.getByRole('log')).toContainText('Ein Fliesenschneider');
  assert.equal(requests[0].context,'none');assert.equal(requests[0].model,'mock-model');assert.equal(requests[0].messages.length,1);
  await chat.getByRole('button',{name:'Chat schließen',exact:true}).click();await page.getByRole('button',{name:'ChatGPT fragen',exact:true}).click();await expect(chat.getByRole('log')).toContainText('Ein Fliesenschneider');
  fail=true;await question.fill('Welche Materialien?');await chat.getByRole('button',{name:'Senden',exact:true}).click();await expect(chat).toContainText('Simulierter Verbindungsfehler');await expect(question).toHaveValue('Welche Materialien?');assert.equal(requests[1].messages.length,3);
  await page.emulateMedia({colorScheme:'dark'});await expect(page.locator('.general-assistant-toggle img')).toHaveAttribute('src','/static/branding/logo-active-dark.svg');await page.screenshot({path:'/tmp/phb-general-assistant-dark.png'});
  connected=false;await page.reload();await expect(page.getByRole('button',{name:'ChatGPT fragen',exact:true})).toHaveCount(0);assert.deepEqual(errors,[]);
  console.log('PASS floating chat, chosen model, general context, history on close, error/retry integrity, theme logo and hidden when disconnected.');
 }catch(e){await page.screenshot({path:'/tmp/phb-general-assistant-debug.png'});throw e;}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
