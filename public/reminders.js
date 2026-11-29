import {coreText} from './core-cloud-messages.js';
import {accountMessage as m} from './account-cloud-messages.js';
import {captureDeviceOwner,readDeviceCache,writeDeviceCache} from './device-cache.js';
import {request} from './diary-api.js';
import {escape as e} from './html.js';
import {createReminderSchedulePanel} from './reminder-schedules.js';

const bytes=value=>Uint8Array.from(atob(value.replaceAll('-','+').replaceAll('_','/')),character=>character.charCodeAt(0));
const sameKey=(a,b)=>a&&new Uint8Array(a).length===b.length&&new Uint8Array(a).every((value,index)=>value===b[index]);
const pendingTests=new Map();
const connectionPath='/api/reminders/connection';
const syncStates=(globalThis[Symbol.for('nourishing.pushSync')]??=new Map());
const ownerKey=owner=>owner?`${owner.ownerId}:${owner.epoch}`:'ephemeral';
const sameOwner=(a,b)=>a===b||(!!a&&!!b&&a.ownerId===b.ownerId&&a.epoch===b.epoch);
function syncStateFor(owner){
 const key=ownerKey(owner);
 let state=syncStates.get(key);
 if(!state){state={owner,desired:null,running:false,installing:false,installAbort:null,data:null,promise:null,listeners:new Set()};syncStates.set(key,state);}
 return state;
}
function ownerStillCurrent(owner){
 return !owner||sameOwner(owner,captureDeviceOwner());
}
async function endpointFingerprint(endpoint){
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(endpoint)));
 return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
}
async function persistConnectionCache(owner,result){
 if(!owner||!result)return;
 const cached=await readDeviceCache(connectionPath).catch(()=>({}));
 if(owner.ownerId===cached.ticket?.ownerId&&owner.epoch===cached.ticket.epoch){
  await writeDeviceCache(connectionPath,result,cached.ticket).catch(()=>false);
 }
}
function notifyListeners(state,event){
 for(const listener of [...state.listeners])listener(event);
}
function kickPushSync(state){
 if(state.running)return state.promise;
 state.running=true;
 const promise=(async()=>{
  try{
   while(state.desired!==null){
    if(!ownerStillCurrent(state.owner)){state.desired=null;break;}
    const target=state.desired;
    let removingSubscription=null,localSub=null,mutated=false;
    try{
     if(target){
      if(!state.data||(!state.data.publicKey&&state.data.configured!==false)){
       const cached=state.owner?await readDeviceCache(connectionPath).catch(()=>({})):{};
       if(cached.value?.configured!==undefined&&(cached.value.publicKey||cached.value.configured===false)){
        state.data=cached.value;
       }
      }
      if(!state.data||(!state.data.publicKey&&state.data.configured!==false)){
       const fetched=await request(connectionPath,undefined,undefined,{owner:state.owner,canonical:true});
       if(!ownerStillCurrent(state.owner)){state.desired=null;break;}
       state.data=fetched;
      }
      if(!state.data.configured)throw Error(m('accountCloud.notificationsAreUnavailable'));
      if(state.desired!==true)continue;
      let registration=await navigator.serviceWorker.getRegistration('/');
      if(!ownerStillCurrent(state.owner)){state.desired=null;break;}
      if(state.desired!==true)continue;
      if(!registration||!registration.active){
       if(!state.listeners.size){state.desired=null;break;}
       state.installing=true;
       state.installAbort=new AbortController();
       notifyListeners(state,{type:'state'});
       try{
        registration=await readyPushRegistration(state.installAbort.signal,()=>notifyListeners(state,{type:'status',text:m('mobileNutrientDetail.loading')}));
       }finally{
        state.installing=false;
        state.installAbort=null;
       }
       notifyListeners(state,{type:'status',text:''});
       if(!ownerStillCurrent(state.owner)){state.desired=null;break;}
       if(state.desired!==true)continue;
      }
      const key=bytes(state.data.publicKey);
      let subscription=await registration.pushManager.getSubscription();
      if(!ownerStillCurrent(state.owner)){state.desired=null;break;}
      if(subscription&&!sameKey(subscription.options.applicationServerKey,key)){
       await subscription.unsubscribe();
       if(!ownerStillCurrent(state.owner)){state.desired=null;break;}
       subscription=null;
      }
      if(state.desired!==true)continue;
      if(!subscription){
       subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
       if(!ownerStillCurrent(state.owner)){try{await subscription.unsubscribe();}catch{/* The browser retains ownership if cleanup fails. */}state.desired=null;break;}
      }
      localSub=subscription;
      if(state.desired!==true)continue;
      mutated=true;
      const result=await request('/api/reminders/subscribe',{subscription:subscription.toJSON(),label:m('privacy.browserTitle')});
      if(!ownerStillCurrent(state.owner)){state.desired=null;break;}
      state.data=result;
      await persistConnectionCache(state.owner,result);
      if(state.desired===true){
       state.desired=null;
       notifyListeners(state,{type:'synced',result,endpoint:subscription.endpoint,registered:true});
      }
     }else{
      const registration=await navigator.serviceWorker.getRegistration('/');
      const subscription=await registration?.pushManager?.getSubscription();
      if(!ownerStillCurrent(state.owner)){state.desired=null;break;}
      if(state.desired!==false)continue;
      if(!subscription){
       if(state.desired===false){
        state.desired=null;
        notifyListeners(state,{type:'synced',result:state.data,endpoint:null,registered:false});
       }
       continue;
      }
      removingSubscription=subscription;
      mutated=true;
      const result=await request('/api/reminders/unsubscribe',{endpoint:subscription.endpoint});
      await subscription.unsubscribe();
      if(!ownerStillCurrent(state.owner)){state.desired=null;break;}
      state.data=result;
      await persistConnectionCache(state.owner,result);
      if(state.desired===false){
       state.desired=null;
       notifyListeners(state,{type:'synced',result,endpoint:null,registered:false});
      }
     }
    }catch(error){
     if(error?.name==='AbortError'||!ownerStillCurrent(state.owner)){state.desired=null;break;}
     if(state.desired!==target)continue;
     if(mutated){
      // A lost reply can follow a successful registration or removal.
      try{
       const latest=await request(connectionPath,undefined,undefined,{owner:state.owner,fresh:true,canonical:true});
       if(!ownerStillCurrent(state.owner)){state.desired=null;break;}
       state.data=latest;
       await persistConnectionCache(state.owner,latest);
       const reg=await navigator.serviceWorker.getRegistration('/').catch(()=>null);
       const sub=await reg?.pushManager?.getSubscription().catch(()=>null);
       const ep=sub?.endpoint??null;
       const fp=ep?await endpointFingerprint(ep):null;
       const nowRegistered=Boolean(fp&&latest.devices.some(device=>device.currentOrigin&&device.endpointDigest===fp));
       if(target&&nowRegistered){
        state.desired=null;
        notifyListeners(state,{type:'synced',result:latest,endpoint:ep,registered:true});
        continue;
       }
       if(!target&&!nowRegistered&&removingSubscription){
        if(ep===removingSubscription.endpoint)await removingSubscription.unsubscribe().catch(()=>{});
        state.desired=null;
        notifyListeners(state,{type:'synced',result:latest,endpoint:null,registered:false});
        continue;
       }
       state.desired=null;
       notifyListeners(state,{type:'error',error,result:latest,endpoint:ep,registered:nowRegistered,known:true});
       break;
      }catch{
       state.desired=null;
       state.data=null;
       notifyListeners(state,{type:'error',error,result:null,endpoint:null,registered:!target,known:false});
       break;
      }
     }
     state.desired=null;
     notifyListeners(state,{type:'error',error,result:state.data,endpoint:localSub?.endpoint??null,registered:!target,known:true});
     break;
    }
   }
  }finally{
   state.running=false;
   state.installing=false;
   state.installAbort=null;
   if(state.promise===promise)state.promise=null;
   if(state.desired!==null&&ownerStillCurrent(state.owner))kickPushSync(state);
  }
 })();
 state.promise=promise;
 return promise;
}
export async function waitForPushSync(){
 while(true){
  const active=[...syncStates.values()].map(state=>state.promise).filter(Boolean);
  if(!active.length)return;
  await Promise.all(active);
 }
}
async function readyPushRegistration(signal,onInstalling){
 const service=navigator.serviceWorker;
 const unavailable=()=>Error(m('accountCloud.refreshNourishingThenConnectAgain'));
 let registration=await service.getRegistration('/');
 signal.throwIfAborted();
 if(!registration){
  try{registration=await service.register('/sw.js',{scope:'/',updateViaCache:'none'});}
  catch{throw unavailable();}
 }
 signal.throwIfAborted();
 if(registration.active)return registration;
 const worker=registration.installing??registration.waiting;
 if(!worker)throw unavailable();
 onInstalling();
 await new Promise((resolve,reject)=>{
  const stop=()=>{clearTimeout(timer);worker.removeEventListener('statechange',changed);signal.removeEventListener('abort',cancel);};
  const cancel=()=>{stop();reject(signal.reason);};
  const fail=()=>{stop();reject(unavailable());};
  function changed(){
   if(worker.state==='redundant')fail();
   else if(registration.active){stop();resolve();}
  }
  const timer=setTimeout(fail,90000);
  worker.addEventListener('statechange',changed);
  signal.addEventListener('abort',cancel,{once:true});
  changed();
 });
 return registration;
}
export async function disconnectCurrentPush(){
 pendingTests.clear();
 for(const state of syncStates.values()){state.installAbort?.abort();state.desired=null;}
 syncStates.clear();
 if(!('serviceWorker'in navigator))return {disconnected:true,serverDisconnected:true,browserDisconnected:true};
 let subscription;
 try{const registration=await navigator.serviceWorker.getRegistration('/');subscription=await registration?.pushManager?.getSubscription();}
 catch{return {disconnected:false,serverDisconnected:false,browserDisconnected:false};}
 if(!subscription)return {disconnected:true,serverDisconnected:true,browserDisconnected:true};
 let serverDisconnected=false,browserDisconnected=false;
 try{await request('/api/reminders/unsubscribe',{endpoint:subscription.endpoint});serverDisconnected=true;}catch{/* Logout still removes the browser subscription when the server is offline. */}
 try{browserDisconnected=await subscription.unsubscribe()===true;}catch{/* Report this to logout without blocking session removal. */}
 return {disconnected:serverDisconnected||browserDisconnected,serverDisconnected,browserDisconnected};
}
export function mountReminders({root,notifications=false}){
 root.innerHTML=`<section class="push-panel${notifications?' push-notifications':''}"><p role="status">${notifications?'':m("mobileNutrientDetail.loading")}</p><div data-push-controls></div></section>`;
 const panel=root.querySelector('.push-panel'),message=panel.querySelector('[role=status]'),controls=panel.querySelector('[data-push-controls]');
 let data,busy=false,failed=false,disposed=false,readAbort,requestingPermission=false,localEndpoint=null,registeredHere=false,devicesOpen=false;
 const lifetime=new AbortController(),owner=captureDeviceOwner();
 const syncState=notifications?syncStateFor(owner):null;
 let connectionKnown=false;
 const alive=()=>!disposed&&panel.isConnected;
 const supported=()=>window.isSecureContext&&'Notification'in window&&'PushManager'in window&&'serviceWorker'in navigator;
 const notify=text=>{if(alive())message.textContent=text;};
 async function localSubscription(){
  const registration=await navigator.serviceWorker.getRegistration('/');
  return registration?.pushManager?.getSubscription();
 }
 async function refresh({fresh=true,receipt}={}){
  if(!alive())return;
  readAbort?.abort();const controller=new AbortController();readAbort=controller;
  if(!notifications){
   data=await request('/api/reminders',undefined,controller.signal);
   if(!alive())return;
   try{localEndpoint=supported()?(await localSubscription())?.endpoint:null;}catch{localEndpoint=null;}
   return;
  }
  if(syncState.desired!==null){
   registeredHere=syncState.desired;connectionKnown=true;render();return;
  }
  const subscription=supported()&&Notification.permission==='granted'?await localSubscription():null;
  if(!alive()||controller.signal.aborted)return;
  localEndpoint=subscription?.endpoint??null;
  if(!localEndpoint){
   registeredHere=false;connectionKnown=true;render();return;
  }
  const fingerprint=await endpointFingerprint(localEndpoint);
  if(!alive()||controller.signal.aborted)return;
  function apply(result){
   if(!alive()||controller.signal.aborted||syncState.desired!==null)return;
   data=result;syncState.data=result;registeredHere=result.devices.some(device=>device.currentOrigin&&device.endpointDigest===fingerprint);
   connectionKnown=true;render();
  }
  apply(receipt??await request(connectionPath,undefined,controller.signal,{owner,fresh,onRefresh:apply,canonical:true}));
 }
 async function loadNotifications({fresh=false}={}){
  if(!alive())return;
  failed=false;
  if(syncState.desired!==null){
   registeredHere=syncState.desired;connectionKnown=true;render();return;
  }
  if(!supported()||Notification.permission!=='granted'){
   localEndpoint=null;registeredHere=false;connectionKnown=true;render();return;
  }
  render();
  try{
   await refresh({fresh});
   if(alive())render();
  }catch(error){
   if(alive()&&error?.name!=='AbortError'){failed=true;notify(error.message);render();}
  }
 }
 const onSyncEvent=event=>{
  if(!alive())return;
  if(event.type==='state'){render();return;}
  if(event.type==='status'){notify(event.text);render();return;}
  if(event.type==='synced'){
   data=event.result??data;localEndpoint=event.endpoint;registeredHere=event.registered;connectionKnown=true;failed=false;notify('');render();
   return;
  }
  if(event.type==='error'){
   data=event.result;localEndpoint=event.endpoint;registeredHere=event.registered;connectionKnown=event.known;failed=true;notify(event.error.message);render();
  }
 };
 if(syncState)syncState.listeners.add(onSyncEvent);
 const schedules=createReminderSchedulePanel({getData:()=>data,refresh,notify});
 function render(){
  if(!alive())return;
  const reload=`<button type="button" data-push-reload>${m("mobileNutrientDetail.reload")}</button>`;
  if(notifications){
   if(!connectionKnown&&failed){controls.innerHTML=reload;return;}
   const allowed=syncState.desired??(registeredHere&&Notification.permission==='granted');
   const disabled=requestingPermission||syncState.installing||!connectionKnown;
   let input=controls.querySelector('[data-notifications-enabled]');
   if(!input){
    controls.innerHTML=`<label class="mds-row"><strong>${coreText('more.allowNotifications')}</strong><input type="checkbox" role="switch" class="dc-switch" data-notifications-enabled></label>`;
    input=controls.querySelector('[data-notifications-enabled]');
   }
   input.checked=allowed;
   input.disabled=disabled;
   input.indeterminate=!connectionKnown;
   return;
  }
  if(!data){controls.innerHTML=reload;return;}
  if(!data.configured){controls.innerHTML=`<p>${m("accountCloud.notificationsAreUnavailable")}</p>`+reload;return;}
  const permission=supported()?Notification.permission:'unsupported',canConnect=supported()&&permission!=='denied';
  const status=permission==='unsupported'?m("accountCloud.useASupportedBrowserOrInstalledApp"):permission==='denied'?m("accountCloud.allowNotificationsInYourBrowserSettings"):localEndpoint?m("accountCloud.browserSubscriptionActive"):permission==='granted'?m("accountCloud.readyToConnect"):m("accountCloud.notConnected");
  const browserControls=`<section class="push-browser"><h2>${m("privacy.browserTitle")}</h2><p class="push-muted">${status}</p><div class="push-actions"><button type="button" class="primary" data-connect ${canConnect?'':'disabled'}>${m("reminders.connect")}</button>${localEndpoint?`<button type="button" data-test-local>${m(pendingTests.has(localEndpoint)?"accountCloud.checkResult":"reminders.test")}</button>`:""}<button type="button" data-disconnect ${localEndpoint?'':'hidden'}>${m("reminders.disconnect")}</button></div></section>`;
  const devices=`<details class="push-connections" ${devicesOpen?'open':''}><summary>${m("accountCloud.connectedDevices")} <span>${data.devices.length}</span></summary><ul class="push-devices">${data.devices.map(device=>`<li><span>${e(device.label||m("accountCloud.browser"))}</span><div class="push-actions"><button type="button" data-test="${e(device.id)}" ${device.currentOrigin?'':'disabled'}>${pendingTests.has(device.id)?m("accountCloud.checkResult"):m("accountCloud.test")}</button><button type="button" data-remove="${e(device.id)}">${m("reminders.remove")}</button></div></li>`).join('')||`<li class="push-muted">${m("accountCloud.noConnectedDevices")}</li>`}</ul>${!schedules.locked&&!failed?reload:''}</details>`;
  controls.innerHTML=`${schedules.editing?'':browserControls}${schedules.html()}${schedules.editing?'':devices}${schedules.locked||failed?`<div class="push-reload">${schedules.locked?`<p>${m("mobileNutrientTargets.unknown")}</p>`:''}${reload}</div>`:''}`;
  if(busy||schedules.locked)controls.querySelectorAll('button,input,select').forEach(control=>{if(!control.hasAttribute('data-push-reload')||busy)control.disabled=true;});
 }
 async function run(action,{loading=false}={}){
  if(busy||!alive())return;busy=true;failed=false;notify(loading?m('mobileNutrientDetail.loading'):'');
  try{const task=action();render();await task;if(loading)notify('');}catch(error){if(error.name!=='AbortError'){failed=true;notify(error.message);}}finally{busy=false;render();}
 }
 async function connect(permission){
  const granted=await permission;if(!alive())return;if(granted!=='granted')throw Error(m("accountCloud.notificationsWereNotAllowed"));
  const registration=await readyPushRegistration(lifetime.signal,()=>notify(m('mobileNutrientDetail.loading')));
  if(!alive())return;notify('');
  const key=bytes(data.publicKey);let subscription=await registration.pushManager.getSubscription();if(!alive())return;
  if(subscription&&!sameKey(subscription.options.applicationServerKey,key)){await subscription.unsubscribe();if(!alive())return;subscription=null;}
  if(!subscription){subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});if(!alive()){try{await subscription.unsubscribe();}catch{/* The browser retains ownership if cleanup fails. */}return;}}
  if(!alive())return;
  await request('/api/reminders/subscribe',{subscription:subscription.toJSON(),label:m("privacy.browserTitle")});if(!alive())return;
  await refresh();devicesOpen=true;notify(m("accountCloud.connectedSendATestNotification"));
 }
 controls.onclick=event=>{
  if(event.target.hasAttribute('data-notifications-enabled')){void toggleNotifications(event.target);return;}
  const button=event.target.closest('button');if(!button||button.disabled||busy||!alive())return;
  if(button.hasAttribute('data-push-reload')){if(notifications){notify('');void loadNotifications({fresh:true});}else void run(()=>schedules.reload());return;}
  if(schedules.locked)return;
  if(button.dataset.reminderAction)void run(()=>schedules.action(button));
  else if(button.hasAttribute('data-connect')){
   // Ask only in this click; permission, browser connection and account resume are separate.
   const permission=Notification.requestPermission();void run(()=>connect(permission));
  }else if(button.hasAttribute('data-disconnect'))void run(async()=>{
   const registration=await navigator.serviceWorker.getRegistration('/');if(!alive())return;const subscription=await registration?.pushManager.getSubscription();if(!alive())return;
   if(subscription){await request('/api/reminders/unsubscribe',{endpoint:subscription.endpoint});await subscription.unsubscribe();if(!alive())return;await refresh();}notify(m("accountCloud.disconnected"));
  });
  else if(button.dataset.remove)void run(async()=>{await request('/api/reminders/unsubscribe',{id:button.dataset.remove});pendingTests.delete(button.dataset.remove);if(!alive())return;await refresh();notify(m("accountCloud.deviceRemoved"));});
  else if(button.dataset.test||button.hasAttribute('data-test-local'))void run(async()=>{
   const target=button.dataset.test?{deviceId:button.dataset.test}:{endpoint:localEndpoint};
   const id=target.deviceId??target.endpoint;if(!id)return;
   if(!pendingTests.has(id))pendingTests.set(id,crypto.randomUUID());
   try{const result=await request('/api/reminders/test',{...target,requestId:pendingTests.get(id)});pendingTests.delete(id);if(!alive())return;
    notify({accepted:m("accountCloud.sentCheckYourNotifications"),expired:m("accountCloud.connectionExpiredConnectThisBrowserAgain"),rejected:m("accountCloud.thePushServiceRejectedTheNotification"),unknown:m("accountCloud.deliveryNotConfirmed")}[result.outcome]??m("accountCloud.deliveryNotConfirmed"));
    if(result.outcome==='expired')await refresh();
   }catch(error){if(error.status&&error.status<500)pendingTests.delete(id);throw error;}
  });
 };
 async function toggleNotifications(input){
  if(!alive()||requestingPermission||syncState.installing||!connectionKnown)return;
  const enable=input.checked;
  if(!supported()){failed=true;notify(m('accountCloud.useASupportedBrowserOrInstalledApp'));render();return;}
  if(enable&&Notification.permission==='denied'){failed=true;notify(m('accountCloud.allowNotificationsInYourBrowserSettings'));render();return;}
  if(enable&&Notification.permission!=='granted'){
   // Ask from this tap, before any network or service worker read.
   const permissionPromise=Notification.requestPermission();
   requestingPermission=true;failed=false;notify('');render();
   let permission;
   try{permission=await permissionPromise;}
   finally{requestingPermission=false;}
   if(!alive())return;
   if(permission!=='granted'){failed=true;notify(m('accountCloud.notificationsWereNotAllowed'));render();return;}
  }
  readAbort?.abort();
  failed=false;
  notify('');
  syncState.desired=enable;
  registeredHere=enable;
  connectionKnown=true;
  render();
  void kickPushSync(syncState);
 }
 const capture=event=>{const form=event.target.form;if(form?.hasAttribute('data-reminder-form')){schedules.capture(form);if(event.target.name==='kind')schedules.changed(form);}};
 controls.oninput=capture;controls.onchange=capture;
 controls.addEventListener('toggle',event=>{if(event.target.classList.contains('push-connections'))devicesOpen=event.target.open;},true);
 controls.onsubmit=event=>{if(event.target.hasAttribute('data-reminder-form')){event.preventDefault();void run(()=>schedules.submit(event.target));}};
 const resume=()=>{if(document.visibilityState==='visible'&&alive()&&!requestingPermission&&!syncState.running&&syncState.desired===null)void loadNotifications({fresh:true});};
 if(notifications)document.addEventListener('visibilitychange',resume);
 function dispose(){
  if(disposed)return;disposed=true;lifetime.abort();
  if(syncState){
   syncState.listeners.delete(onSyncEvent);
   if(syncState.installing&&!syncState.listeners.size)syncState.installAbort?.abort();
  }
  document.removeEventListener('visibilitychange',resume);readAbort?.abort();observer.disconnect();controls.onclick=controls.oninput=controls.onchange=controls.onsubmit=null;
 }
 const observer=new MutationObserver(()=>{if(!panel.isConnected)dispose();});observer.observe(document.body,{childList:true,subtree:true});
 if(notifications)void loadNotifications({fresh:false});else void run(()=>refresh({fresh:false}),{loading:true});
 return {dispose,back(){if((!notifications&&busy)||schedules.locked)return false;if(schedules.back()){notify('');render();return true;}return false;}};
}
