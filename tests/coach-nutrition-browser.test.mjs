import {CHROME_EXECUTABLE} from './_chrome.mjs';
import {barcodeAssets} from '../scripts/package-barcode-assets.mjs';
const packagedAssets=new Map((await barcodeAssets()).map(asset=>['/'+asset.path,asset]));
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {chromium} from 'playwright-core';
import {initialState} from '../server/domain/workspace.mjs';
import {dashboardView} from '../server/dashboard-view.mjs';
import {reportView} from '../server/nutrition-views.mjs';
import {coachView,applyCoachCommand} from '../server/coach-view.mjs';
import {createCloudCoach} from '../server/cloud-coach.mjs';

test('Discover Dashboard Coach card runs inline prompts, feedback, and opens auto-save Coach Settings',async()=>{
 const state=initialState(),day='2026-11-15',context={now:new Date(day+'T18:00:00Z'),timeZone:'UTC'},requests=[],prompts=[];
 const coach=createCloudCoach({apiKey:''});
 const server=createServer(async(req,res)=>{try{
  const url=new URL(req.url,'http://localhost'),path=url.pathname;
  if(packagedAssets.has(path)){const asset=packagedAssets.get(path);res.setHeader('Content-Type',asset.type);return res.end(asset.body);}
  if(path==='/'){res.setHeader('Content-Type','text/html');return res.end(`<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/dashboard.css"><link rel="stylesheet" href="/coach.css"><main></main><aside></aside><script type="module">import {mountNutrition} from '/nutrition.js';const content=document.querySelector('aside');window.mount=mountNutrition({page:document.querySelector('main'),mode:'discover',date:()=>'${day}',show:html=>content.innerHTML=html,close:()=>content.replaceChildren(),header:title=>'<h1>'+title+'</h1>',content,onChange:async()=>{}});</script>`);}
  if(path.startsWith('/api/')){
   requests.push(path);res.setHeader('Content-Type','application/json');
   if(path==='/api/dashboard')return res.end(JSON.stringify(dashboardView(state,{date:day},context)));
   if(path==='/api/nutrition-report'){const options=Object.fromEntries(url.searchParams);for(const key of ['includeToday','includeSupplements'])options[key]=options[key]==='true';return res.end(JSON.stringify(reportView(state,options,context)));}
   if(path==='/api/workspace/command'){let raw='';for await(const chunk of req)raw+=chunk;return res.end(JSON.stringify(applyCoachCommand(state,JSON.parse(raw)).result));}
   if(path==='/api/coach/preferences')return res.end(JSON.stringify(coachView(state)));
   if(path==='/api/coach/prompt'){let raw='';for await(const chunk of req)raw+=chunk;const input=JSON.parse(raw);prompts.push(input);return res.end(JSON.stringify(await coach.respond(state,input,{firstName:'Eric',now:context.now,timeZone:'UTC'})));}
   throw Error('Unexpected API '+path);
  }
  if(!/^\/[a-zA-Z0-9_./-]+\.(?:m?js|css|json|woff2|svg)$/.test(path)||path.includes('..'))return res.writeHead(404).end();
  res.setHeader('Content-Type',/\.m?js$/.test(path)?'text/javascript':path.endsWith('.svg')?'image/svg+xml':path.endsWith('.json')?'application/json':path.endsWith('.woff2')?'font/woff2':'text/css');res.end(readFileSync(new URL('../public'+path,import.meta.url)));
 }catch(error){res.writeHead(500).end(JSON.stringify({error:error.message}));}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let browser;
 try{
  browser=await chromium.launch({executablePath:CHROME_EXECUTABLE,headless:true});const page=await browser.newPage({viewport:{width:412,height:915}});page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.locator('[data-coach-prompt="daily_summary"]').waitFor();
  assert.equal(await page.locator('[data-coach-prompt]').count(),5);
  await page.locator('[data-coach-prompt="daily_summary"]').click();
  await page.locator('.dc-coach-section').first().waitFor();
  assert.equal(prompts[0].prompt,'daily_summary');
  await page.locator('[data-coach-feedback="up"]').click();
  assert.equal(await page.locator('[data-coach-feedback="up"]').getAttribute('aria-pressed'),'true');
  await page.locator('.dc-coach-feedback').filter({hasText:'Thanks for your feedback!'}).waitFor();
  await page.locator('[data-coach-back]').click();
  await page.locator('[data-coach-prompt="recommend_meal"]').waitFor();
  await page.locator('[data-discover="coach"]').click();
  await page.locator('[data-coach-settings]').waitFor();
  const strength=page.getByRole('button',{name:'Strength',exact:true});
  await strength.waitFor();
  assert.ok((await strength.boundingBox()).height>=44,'Goal choices keep full touch area');
  const saved=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/workspace/command');
  await strength.click();
  await saved;
  assert.equal(state.settings.coachPreferences.goals,'Strength');
  await page.locator('[data-coach-settings-back]').click();
  assert.equal(await page.locator('aside').textContent(),'');
  assert.deepEqual(errors,[]);
  await page.evaluate(()=>window.mount.dispose());
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});
