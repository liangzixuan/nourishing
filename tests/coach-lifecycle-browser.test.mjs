import {CHROME_EXECUTABLE} from './_chrome.mjs';
import {waitForOutboxIdle} from './fixtures/browser-outbox.mjs';
import {barcodeAssets} from '../scripts/package-barcode-assets.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync,existsSync,mkdirSync} from 'node:fs';
import {resolve,extname} from 'node:path';
import {chromium} from 'playwright-core';
import {initialState,act} from '../server/domain/workspace.mjs';
import {createDataRepository} from '../server/data-repository.mjs';
import {createWorkspaceStore} from '../server/workspace-store.mjs';
import {coachView} from '../server/coach-view.mjs';
import {createCloudCoach} from '../server/cloud-coach.mjs';
import {reportView} from '../server/nutrition-views.mjs';
import {dashboardView} from '../server/dashboard-view.mjs';
import {displayView} from '../server/display-settings.mjs';
import {createWebHandler} from '../server/http.mjs';
import {diaryStoreFixture} from './fixtures/diary-store.mjs';

test('Coach Dashboard card and auto-save Settings preserve exact receipts, stale rebases, and CSP compliance',async()=>{
 const date=new Date().toLocaleDateString('en-CA'),seed=initialState();seed.foods=[{id:'rice',name:'Rice',grams:100,nutrients:{calories:133,protein:3,carbs:28,fat:1}},{id:'chicken',name:'Chicken',grams:100,nutrients:{calories:165,protein:30,carbs:0,fat:5}}];
 for(const foodId of ['rice','chicken'])act(seed,'entry.add',{foodId,date,group:'Lunch',amount:1});
 seed.settings.coachPreferences={goals:'Custom goal, Strength',dietaryPreferences:'Custom diet, Vegetarian',notes:'Original'};
 const fixture=diaryStoreFixture(seed),store=createWorkspaceStore(fixture.db,'fixture'),repository=createDataRepository(fixture.db,'fixture'),clock={now:new Date(),timeZone:'UTC'},writes=[],before=fixture.state(),coach=createCloudCoach({apiKey:''});
 let reject=false,lose=false,conflict=false,base,handler,browser,page;
 const service={current:async()=>({id:'fixture',email:'fixture@example.com',name:'Eric Example'}),offlineSnapshot:()=>store.offlineSnapshot(),readDiary:async(_,day)=>repository.diary(day,clock),display:async()=>displayView(fixture.state()),nutritionReport:async(_,input)=>reportView(fixture.state(),input,clock),dashboard:async(_,input)=>dashboardView(fixture.state(),{date:input},clock),coachPreferences:async()=>coachView(fixture.state()),coachPrompt:async(_,input)=>coach.respond(fixture.state(),input,{firstName:'Eric',now:clock.now,timeZone:'UTC'}),workspaceCommand:async(_,input)=>{writes.push(structuredClone(input));if(conflict){conflict=false;throw {code:409,publicMessage:'Settings changed'};}if(reject){reject=false;throw {code:400,publicMessage:'Setting could not be saved'};}const result=await store.command(input);if(lose){lose=false;throw {code:503,publicMessage:'Save reply interrupted'};}return result;}};
 const vendor=new Map((await barcodeAssets()).map(asset=>['/'+asset.path,asset]));
 const assets={get(path){if(vendor.has(path))return vendor.get(path);const relative=path==='/diary'?'/diary.html':path;for(const root of ['public']){const file=resolve(root,'.'+relative);if(!file.startsWith(resolve(root)+'\\')&&!file.startsWith(resolve(root)+'/'))continue;const ext=extname(file);if(existsSync(file)&&['.html','.js','.mjs','.css','.svg','.woff2'].includes(ext))return {body:readFileSync(file),type:ext==='.html'?'text/html':ext==='.css'?'text/css':ext==='.svg'?'image/svg+xml':ext==='.woff2'?'font/woff2':'text/javascript'};}}};
 const server=createServer(async(req,res)=>{const response=await handler(new Request(base+req.url,{method:req.method,headers:req.headers,...(req.method==='GET'?{}:{body:req,duplex:'half'})}));res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));});await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port;handler=createWebHandler({config:{origin:base},service,assets});

 try{
  browser=await chromium.launch({executablePath:CHROME_EXECUTABLE,headless:true});page=await browser.newPage({viewport:{width:412,height:915},colorScheme:'dark',extraHTTPHeaders:{Cookie:'__Host-nourishing_session=fixture'}});page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.addInitScript(()=>{window.csp=[];document.addEventListener('securitypolicyviolation',e=>window.csp.push(e.violatedDirective));});await page.goto(base+'/diary');await page.locator('.md-diary').waitFor();
  await page.locator('#discover-tab').click();
  await page.locator('.dc-coach-greeting').filter({hasText:'Hi Eric!'}).waitFor();
  await page.locator('[data-coach-prompt="daily_summary"]').click();
  await page.locator('.dc-coach-section').first().waitFor();
  mkdirSync('.local/coach-source',{recursive:true});
  await page.screenshot({path:'.local/coach-source/card-response.png'});
  await page.locator('[data-coach-back]').click();
  await page.locator('[data-coach-prompt="recommend_meal"]').waitFor();

  const openSettings=async()=>{await page.locator('[data-discover="coach"]').click();await page.locator('[data-coach-settings] [data-value="Weight Loss"]').waitFor();};
  await openSettings();
  assert.equal(await page.getByLabel('Notes',{exact:true}).inputValue(),'Original');
  await page.screenshot({path:'.local/coach-source/preferences.png'});

  // Permanent 400 rejection discards cleanly and reverts local UI.
  reject=true;
  await page.getByRole('button',{name:'Weight Loss',exact:true}).click();
  await waitForOutboxIdle(page);
  assert.equal(fixture.state().settings.coachPreferences.goals,'Custom goal, Strength');
  await page.waitForFunction(()=>document.querySelector('[data-value="Weight Loss"]')?.getAttribute('aria-pressed')==='false');

  // Lost 503 reply retries idempotently with identical requestId.
  lose=true;const beforeLose=writes.length;
  await page.getByRole('button',{name:'Weight Loss',exact:true}).click();
  await waitForOutboxIdle(page,()=>writes.length>=beforeLose+2&&fixture.state().settings.coachPreferences.goals==='Custom goal, Strength, Weight Loss');
  assert.equal(writes.at(-1).requestId,writes.at(-2).requestId);
  assert.equal(fixture.state().settings.coachPreferences.dietaryPreferences,'Custom diet, Vegetarian');

  // 409 conflict rebases cleanly with identical requestId when notes change.
  conflict=true;const beforeConflict=writes.length;
  await page.getByLabel('Notes',{exact:true}).fill('Rebased note');
  await page.getByLabel('Notes',{exact:true}).blur();
  await waitForOutboxIdle(page,()=>writes.length>=beforeConflict+2&&fixture.state().settings.coachPreferences.notes==='Rebased note');
  assert.equal(writes.at(-1).requestId,writes.at(-2).requestId);

  // Mobile 320px + 200% font size layout safety.
  await page.setViewportSize({width:320,height:700});
  await page.evaluate(()=>document.documentElement.style.fontSize='200%');
  await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth);
  await page.locator('[data-coach-settings-back]').click();
  await page.waitForFunction(()=>!document.querySelector('[data-coach-settings]'));
  await page.evaluate(()=>document.documentElement.style.fontSize='');
  await page.setViewportSize({width:412,height:915});

  // In-flight prompt shows spinner and cleans up cleanly while opening Settings.
  let release,promptDone=Promise.resolve();
  await page.route('**/api/coach/prompt',async route=>{
   promptDone=new Promise(r=>{release=r;}).then(async()=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(await coach.respond(fixture.state(),{date,prompt:'encouragement'},{firstName:'Eric',now:clock.now,timeZone:'UTC'}))}).catch(()=>{}));
   await promptDone;
  });
  await page.locator('[data-coach-prompt="encouragement"]').click();
  await page.locator('.dc-coach-spinner').waitFor();
  await page.locator('[data-discover="coach-settings"]').click();
  await page.locator('[data-coach-settings]').waitFor();
  release?.();await promptDone;await page.unroute('**/api/coach/prompt');
  await page.locator('[data-coach-settings-back]').click();
  assert.deepEqual(fixture.state().entries,before.entries);
  assert.deepEqual(fixture.state().settings.targets,before.settings.targets);
  assert.deepEqual(errors,[]);
  assert.deepEqual(await page.evaluate(()=>window.csp),[]);
 }finally{await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
});
