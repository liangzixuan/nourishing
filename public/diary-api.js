import {observeReviewTime} from './review-clock.js';
import {lockCurrentOffline} from './offline-session.js';
import {requestErrorMessage} from './request-error.js';
import {coreText} from './core-cloud-messages.js';
import {cacheableRead,cachedRead} from './device-requests.js';
import {readDeviceCache,hasCurrentDeviceOwner,invalidateDeviceCache,invalidateDeviceCachePaths} from './device-cache.js';
import {queueBackgroundWrite,overlayPendingResponse,isBackgroundWritesRunning} from './background-writes.js';
import {localViewForPath} from './local-engine.js';
import {commandEndpoint,invalidationPrefixes} from './command-metadata.js';

let pending=null;
export const clearPending=()=>{pending=null;};

const STALE_ANALYTICS_PREFIXES=['/api/dashboard','/api/charts','/api/nutrition-report','/api/diary/calendar'];

async function invalidateForWrite(ticket,path,body,{preserveCache=false}={}){
 if(!ticket)return;
 const prefixes=invalidationPrefixes(path,body);
 if(!prefixes){if(preserveCache)await invalidateDeviceCachePaths(()=>true,ticket,{staleOnly:true}).catch(()=>{});else await invalidateDeviceCache(ticket).catch(()=>{});return;}
 const editedDate=body?.payload?.date??body?.date??null;
 const matchPrefix=(key,list)=>list.some(prefix=>{
  if(prefix==='/api/diary'&&typeof editedDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(editedDate)){
   return key==='/api/diary?date='+editedDate||key==='/api/diary';
  }
  return key===prefix||key.startsWith(prefix+'?')||key.startsWith(prefix);
 });
 const hard=prefixes.filter(p=>!STALE_ANALYTICS_PREFIXES.includes(p));
 const stale=prefixes.filter(p=>STALE_ANALYTICS_PREFIXES.includes(p));
 if(hard.length)await invalidateDeviceCachePaths(key=>matchPrefix(key,hard),ticket,{staleOnly:preserveCache}).catch(()=>{});
 if(stale.length)await invalidateDeviceCachePaths(key=>matchPrefix(key,stale),ticket,{staleOnly:true}).catch(()=>{});
}

async function network(path,body,signal,{reviewSavedAt}={}){
 const captured=(await readDeviceCache('/api/diary').catch(()=>({}))).ticket;
 let response;try{response=await fetch(path,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',signal,headers:body?{'Content-Type':'application/json',...(reviewSavedAt===undefined?{}:{'X-Nourishing-Review-Saved-At':reviewSavedAt})}:{},...(body?{body:JSON.stringify(body)}:{})});}catch(error){if(error.name==='AbortError')throw error;throw Error(coreText('request.unavailable'),{cause:error});}
 if(response.ok)observeReviewTime(response.headers.get('X-Nourishing-Review-Time'));
 if(response.status===401){
  const current=(await readDeviceCache('/api/diary').catch(()=>({}))).ticket;
  if(captured&&(!current||captured.ownerId!==current.ownerId||captured.epoch!==current.epoch))throw new DOMException('Account changed.','AbortError');
  await lockCurrentOffline(captured);pending=null;document.querySelector('#page')?.replaceChildren();document.querySelector('#sheet-content')?.replaceChildren();location.replace('/login');throw Error(coreText('auth.required'));
 }
 const result=await response.json().catch(()=>{throw Error(coreText('request.unavailable'));});if(!response.ok)throw Object.assign(Error(requestErrorMessage(result,response.status)),{status:response.status,errorCode:result.errorCode});return result;
}
export async function request(path,body,signal,options){
 if(!body&&cacheableRead(path)){
  const original=options?.onRefresh;let nutrientTargetRevision;
  const project=async(value,revision,canonical=false)=>{
   const result=canonical?value:await overlayPendingResponse(path,value,revision);
   if(options?.owner&&!await hasCurrentDeviceOwner(options.owner))throw new DOMException('Account changed.','AbortError');
   return result;
  };
  const value=await cachedRead(path,currentSignal=>network(path,body,currentSignal),signal,{...options,onCached:cached=>{nutrientTargetRevision=cached.nutrientTargetRevision;},...(original?{onRefresh:async next=>original(await project(next))}:{})});
  return project(value,nutrientTargetRevision,options?.canonical);
 }
 // Read-only POST operations never invalidate saved screens or store their
 // transient review tokens. A lost mutation reply still invalidates affected views.
 const changes=body&&path!=='/api/nutrition-report/nutrient'&&path!=='/api/nutrient-detail'&&!/\/(?:analyze|prepare|preview|edit-preview|ingredient-preview|template-preview|parse|answer|search|lookup|resolve|suggestions|oracle|review|export|inspect|test|verification)$/.test(path);
 const ticket=changes?(await readDeviceCache('/api/diary').catch(()=>({}))).ticket:null;
 if(ticket)await invalidateForWrite(ticket,path,body,options);
 try{return await network(path,body,signal,options);}finally{
  if(ticket){await invalidateForWrite(ticket,path,body,options);window.dispatchEvent(new Event('nourishing-data-changed'));}
 }
}
export async function command(revision,type,payload){
 const signature=JSON.stringify({revision,type,payload});if(pending?.signature!==signature)pending={signature,body:{revision,type,payload,requestId:crypto.randomUUID()}};
 const result=await request(commandEndpoint(type),pending.body);pending=null;return result;
}

export async function readScreen(path,{signal,fresh=false,onRefresh,owner,localFallback=true}={}){
 if(!fresh&&localFallback&&cacheableRead(path)){
  const cached=await readDeviceCache(path).catch(()=>({}));
  if(signal?.aborted)throw new DOMException('Request cancelled.','AbortError');
  if(owner&&(cached.ticket?.ownerId!==owner.ownerId||cached.ticket?.epoch!==owner.epoch))throw new DOMException('Account changed.','AbortError');
  if(cached.ticket&&cached.value===undefined){
   const local=await localViewForPath(path,cached.ticket);
   if(signal?.aborted)throw new DOMException('Request cancelled.','AbortError');
   if(local){
    void request(path,undefined,signal,{owner}).then(value=>{if(!signal?.aborted&&value)return onRefresh?.(value);}).catch(()=>{});
    return local;
   }
  }
 }
 return request(path,undefined,signal,{fresh,owner,onRefresh});
}

export async function saveCommand(revision,type,payload,{path='/api/workspace/command',projection={},requestId=crypto.randomUUID(),ticket,cacheKey='/api/diary'}={}){
 if(isBackgroundWritesRunning()){
  const resolvedTicket=ticket??(await readDeviceCache(cacheKey).catch(()=>({}))).ticket;
  if(resolvedTicket)return queueCommand(revision,type,payload,{path,projection,requestId,ticket:resolvedTicket});
 }
 return command(revision,type,payload);
}

export function queueCommand(revision,type,payload,{path='/api/workspace/command',projection={},requestId=crypto.randomUUID(),ticket}={}){
 return queueBackgroundWrite(path,{revision,type,payload,requestId},projection,ticket);
}
export function queuePhoto(revision,payload,projection={}){
 return queueBackgroundWrite('/api/photos/save',{...payload,revision,requestId:crypto.randomUUID()},projection);
}

export function readDiaryCalendarMonth(month,signal){
 return request('/api/diary/calendar?month='+encodeURIComponent(month),undefined,signal);
}
