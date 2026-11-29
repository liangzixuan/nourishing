import {request} from './diary-api.js';
import {readDeviceCache} from './device-cache.js';
import {saveOfflineSnapshot,onOfflineChange,readWriteCopy} from './offline-store.js';
import {warmLocalCatalogIndex} from './local-search.js';
import {warmCatalogNutrition} from './local-catalog-nutrition.js';

let started=false,timer,running=false,again=false;
let warmedDate,warmTimer,warmWorkers=0;
let warmQueue=[],catalogRetry;
let snapshotRead;
/** Share the initial account snapshot across startup and local editors. */
export async function ensureDeviceSnapshot({refresh=false,ownerId}={}){
 const cached=await readDeviceCache('/api/diary'),ticket=cached.ticket;
 if(!ticket||ownerId&&ticket.ownerId!==ownerId)return null;
 const copy=await readWriteCopy();
 if(copy&&(copy.ownerId!==ticket.ownerId||copy.ticket.epoch!==ticket.epoch))return null;
 if(!refresh&&copy?.snapshot?.state&&!copy.locked)return copy;
 const key=JSON.stringify([ticket.ownerId,ticket.epoch]);
 if(snapshotRead?.key===key)return snapshotRead.promise;
 const promise=(async()=>{
  const snapshot=await request('/api/offline');
  return saveOfflineSnapshot(snapshot,{...ticket,revision:copy?.revision??0});
 })();
 snapshotRead={key,promise};
 try{return await promise;}finally{if(snapshotRead?.promise===promise)snapshotRead=null;}
}
function shiftDate(date,delta){
 const d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+delta);return d.toISOString().slice(0,10);
}
async function runWarmWorker(){
 warmWorkers++;
 try{
  while(warmQueue.length){
   const next=warmQueue.shift();
   try{await next();}catch{/* Other cached screens can still refresh. */}
  }
 }finally{warmWorkers--;}
}
async function preparePublicCatalog(){
 await warmLocalCatalogIndex();
 const generation=await warmCatalogNutrition();
 clearTimeout(catalogRetry);
 if(generation)await warmLocalCatalogIndex(generation);
 else if(navigator.onLine&&typeof DecompressionStream==='function'){
  catalogRetry=setTimeout(()=>void preparePublicCatalog(),5*60*1000);
 }
}
async function warmNotificationConnection(){
 if(!window.isSecureContext||!('Notification'in window)||Notification.permission!=='granted'||!('serviceWorker'in navigator))return;
 const registration=await navigator.serviceWorker.getRegistration('/').catch(()=>null);
 const subscription=await registration?.pushManager?.getSubscription().catch(()=>null);
 if(!subscription)return;
 await request('/api/reminders/connection',undefined,undefined,{waitForRefresh:true,canonical:true});
}
export function warmDeviceViews(date,{delay=500,force=false}={}){
 if(!force&&warmedDate===date)return;warmedDate=date;
 clearTimeout(warmTimer);warmQueue=[];
 const from=new Date(date+'T12:00:00Z');from.setUTCDate(from.getUTCDate()-6);
 const firstPaths=[
  '/api/diary?date='+shiftDate(date,-1),
  '/api/dashboard?'+new URLSearchParams({date}),
  '/api/diary?date='+shiftDate(date,1),
  '/api/charts?'+new URLSearchParams({to:date}),
  '/api/snapshots',
  '/api/display',
  '/api/profile-settings?'+new URLSearchParams({date}),
  '/api/target-policies?'+new URLSearchParams({date}),
  '/api/fasting?limit=25',
  '/api/library',
  '/api/library/favorites',
 ];
 const laterPaths=[
  '/api/targets?'+new URLSearchParams({date}),
  '/api/records/options?'+new URLSearchParams({date}),
  '/api/records/exercise-catalog',
  '/api/reminders',
  '/api/repeats?'+new URLSearchParams({date}),
  '/api/nutrition-report?'+new URLSearchParams({from:from.toISOString().slice(0,10),to:date,dayFilter:'nonempty',includeToday:true,includeSupplements:true}),
 ];
 const warm=path=>()=>request(path,undefined,undefined,{waitForRefresh:true,canonical:true});
 // Replacing queued work leaves in-flight reads in their existing slots.
 warmTimer=setTimeout(()=>{
  warmQueue=[...firstPaths.map(warm),preparePublicCatalog,...laterPaths.slice(0,4).map(warm),warmNotificationConnection,...laterPaths.slice(4).map(warm)];
  while(warmWorkers<2&&warmQueue.length)void runWarmWorker();
 },delay);
}
export function startDeviceSync(ownerId){
 if(started||!globalThis.indexedDB)return;started=true;
 const schedule=()=>{clearTimeout(timer);timer=setTimeout(()=>void save(),1500);};
 const rewarm=()=>{if(warmedDate)warmDeviceViews(warmedDate,{delay:1200,force:true});};
 async function save(){
  if(running){again=true;return;}running=true;
  try{
   await ensureDeviceSnapshot({refresh:true,ownerId});
  }catch{/* Online use still works if device storage is full or unavailable. */}
  finally{running=false;if(again){again=false;schedule();}}
 }
 onOfflineChange(async()=>{
  const cached=await readDeviceCache('/api/diary').catch(()=>({}));
  if(!cached.ticket){document.querySelector('#page')?.replaceChildren();document.querySelector('#sheet-content')?.replaceChildren();location.replace('/login');}
 });
 window.addEventListener('nourishing-data-changed',()=>{schedule();rewarm();});
 window.addEventListener('online',()=>{schedule();rewarm();});
 window.addEventListener('pagehide',()=>{clearTimeout(timer);clearTimeout(warmTimer);clearTimeout(catalogRetry);warmQueue=[];warmedDate=undefined;});void save();
}
