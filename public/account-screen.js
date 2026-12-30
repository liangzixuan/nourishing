import {coreText} from './core-cloud-messages.js';
import {moreIcon,moreRow} from './more-source/menu-view.js';
import {accountDisplay,accountDisplayKey,cacheAccountDisplay} from './account-display.js';
import {cachedRead} from './device-requests.js';
import {request as diaryRequest} from './diary-api.js';
import {readDeviceCache,invalidateDeviceCache} from './device-cache.js';
import {queueBackgroundWrite,isBackgroundWritesRunning,overlayPendingResponse} from './background-writes.js';
import {applyAppLanguage,uiLanguage,resolveBrowserLanguage} from './app-language.js';
import {requestErrorMessage} from './request-error.js';
import {accountMessage as m} from './account-cloud-messages.js';
import {applyFontPreferences} from './font-presentation.js';
import {createAccountEditor} from './account-edit.js';
import {applyTheme} from './appearance.js';
import {rememberOfflineAccount,lockCurrentOffline,leaveOfflineAccount} from './offline-session.js';
import {readWriteCopy,clearConflictStash} from './offline-store.js';
import {disconnectCurrentPush} from './reminders.js';
import {installButton,refreshInstallButton} from './pwa.js';
import {createAccountDeletion} from './account-deletion.js';
import {mountBulkDiaryDeletion} from './account-diary-deletion.js';
export function mountAccount({root,embedded=false,section,initialAction,onIdentity=()=>{}}){
let disposed=false,profileSerial=0;const lifetime=new AbortController();
const alive=()=>!disposed&&root.isConnected;
root.classList.add('account-surface');
applyAppLanguage(uiLanguage());
const params=new URLSearchParams(embedded?'':location.search);
const token={userId:params.get('userId'),secret:params.get('secret')};
if(!embedded&&location.search)history.replaceState(null,'',location.pathname);
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(path,body,method='POST',signal){
 const wipe=method!=='GET'&&!['/api/account/reauthenticate','/api/account/update','/api/profile'].includes(path);
 const ticket=wipe?(await readDeviceCache('/api/diary').catch(()=>({}))).ticket:null;
 if(ticket)await invalidateDeviceCache(ticket).catch(()=>{});
 try{return await accountNetwork(path,body,method,signal);}finally{if(ticket)await invalidateDeviceCache(ticket).catch(()=>{});}
}
async function accountNetwork(path,body,method,signal){
  const response=await fetch(path,{method,signal:signal??lifetime.signal,credentials:'same-origin',cache:'no-store',headers:body?{'Content-Type':'application/json'}:{},...(body?{body:JSON.stringify(body)}:{})}).catch(error=>{if(error.name==='AbortError')throw error;throw Error(requestErrorMessage(null,503));});
  const result=await response.json().catch(()=>{throw Error(requestErrorMessage(null,503));});if(!response.ok)throw Object.assign(Error(requestErrorMessage(result,response.status)),{status:response.status,errorCode:result.errorCode});return result;
}
let editor=null,bulk=null;
let deletion=createAccountDeletion({root,request:api,onSignIn:()=>accountForm('login'),beforeDelete:()=>leaveOfflineAccount(root)});
const notice=()=>'<p id="notice" class="notice" role="status"></p>';
function message(text,error=false){const el=root.querySelector('#notice');if(el){el.textContent=text;el.classList.toggle('error',error);}}
async function busy(form,work){const buttons=[...form.querySelectorAll('button')];buttons.forEach(b=>b.disabled=true);message('');try{await work();}catch(error){message(error.message,true);}finally{buttons.forEach(b=>b.disabled=false);}}
const emailField=(autocomplete='email')=>`<label>${m("clients.email")}<input name="email" type="email" autocomplete="${autocomplete}" spellcheck="false" autocapitalize="none" required maxlength="320"></label>`;
const passwordField=(label=m("accountCloud.password"),autocomplete='current-password',name='password')=>`<label>${label}<input name="${name}" type="password" minlength="8" maxlength="256" autocomplete="${autocomplete}" spellcheck="false" autocapitalize="none" required></label>`;
function accountForm(mode){
  applyAppLanguage(resolveBrowserLanguage());
  const register=mode==='register',reset=mode==='reset-password',forgot=mode==='forgot-password';
  const title=register?m("accountCloud.createAccount"):reset?m("accountCloud.newPassword"):forgot?m("accountCloud.resetPassword"):m("accountCloud.signIn");
  root.innerHTML=`<h1>${title}</h1><form>${register?`<label>${m("settings.name")}<input name="name" autocomplete="name" required maxlength="128"></label>`:''}${reset?'':emailField(mode==='login'?'username':'email')}${forgot?'':passwordField(reset?m("accountCloud.newPassword"):m("accountCloud.password"),register||reset?'new-password':'current-password')}${register?passwordField(m('accountCloud.confirmPassword'),'new-password','confirmPassword'):''}<button type="submit">${forgot?m("accountCloud.sendResetLink"):reset?m("accountCloud.savePassword"):title}</button></form>${notice()}<nav class="links">${register||forgot||reset?`<a href="/login">${m("accountCloud.backToSignIn")}</a>`:`<a href="/register">${m("accountCloud.createAccount")}</a><a href="/forgot-password">${m("accountCloud.forgotPassword")}</a>`}</nav>`;
  const form=root.querySelector('form');form.onsubmit=event=>{event.preventDefault();busy(form,async()=>{
    const body=Object.fromEntries(new FormData(form));
    if(register){if(body.password!==body.confirmPassword){message(m('accountCloud.passwordsDoNotMatch'),true);form.elements.confirmPassword.focus();return;}delete body.confirmPassword;}
    if(reset){if(!token.userId||!token.secret)throw Error(m("accountCloud.openTheResetLinkFromYourEmail"));await api('/api/auth/reset',{...token,password:body.password});token.secret=null;form.reset();message(m("accountCloud.passwordUpdatedYouCanSignIn"));return;}
    if(forgot){await api('/api/auth/recovery',body);message(m('accountCloud.recoverySent'));return;}
    await api(`/api/auth/${register?'register':'login'}`,body);await rememberOfflineAccount(await api('/api/account',null,'GET'));form.reset();location.replace((register?'/account':'/diary'));
  });};
}
function verification(){
  root.innerHTML=`<h1>${m("accountCloud.verifyEmail")}</h1><form><button>${m("accountCloud.verifyEmail")}</button></form>${notice()}<a href="/account">${m("accountCloud.continueToAccount")}</a>`;
  const form=root.querySelector('form');form.onsubmit=e=>{e.preventDefault();busy(form,async()=>{if(!token.userId||!token.secret)throw Error(m("accountCloud.openTheVerificationLinkFromYourEmail"));await api('/api/auth/verify',token);token.secret=null;form.hidden=true;message(m("accountCloud.emailVerifiedStatus"));});};
}
async function profile(knownUser=null){
  const serial=++profileSerial;
  let user;try{user=knownUser?.id?knownUser:embedded?await overlayPendingResponse(accountDisplayKey,await cachedRead(accountDisplayKey,async signal=>{
    const value=await api('/api/account',null,'GET',signal);
    const {ticket}=await readDeviceCache(accountDisplayKey);
    if(ticket&&ticket.ownerId!==value.id)throw new DOMException('Account changed.','AbortError');
    return accountDisplay(value);
  },lifetime.signal,{onRefresh:async value=>{const projected=await overlayPendingResponse(accountDisplayKey,value);if(alive()&&!bulk&&section!=='delete-account'&&serial===profileSerial&&!root.querySelector('dialog[open]')&&!root.querySelector('form:focus-within'))void profile(projected);}})):await api('/api/account',null,'GET');}catch(error){if(!alive()||serial!==profileSerial)return;if(error.status===401){await lockCurrentOffline();if(!await deletion.recover())accountForm('login');return;}root.innerHTML=`<h1>${m("mobileMore.account")}</h1>${notice()}<button id="retry">${m("mobileSuggest.retry")}</button>`;message(error.message,true);root.querySelector('#retry').onclick=profile;return;}
  if(!alive()||serial!==profileSerial)return;
  if(!embedded)await rememberOfflineAccount(user);
  else if(knownUser){const {ticket}=await readDeviceCache(accountDisplayKey);await cacheAccountDisplay(user,ticket);}
  if(!alive()||serial!==profileSerial)return;
  onIdentity(accountDisplay(user));
  const applyDisplay=display=>{
   if(!alive()||serial!==profileSerial||!display?.settings)return;
   if(display.settings.appLanguage)applyAppLanguage(display.settings.appLanguage);
   applyTheme(display.settings.theme);applyFontPreferences(display.settings);
  };
  if(embedded){
   void diaryRequest('/api/display',undefined,lifetime.signal).then(applyDisplay).catch(()=>{});
  }else{
   const display=await api('/api/display',null,'GET').catch(()=>null);
   if(!alive()||serial!==profileSerial)return;
   if(display?.settings?.appLanguage)applyAppLanguage(display.settings.appLanguage);
   applyTheme(display?.settings?.theme);applyFontPreferences(display?.settings);
  }
  if(section==='delete-account'){deletion.open({inline:true});return;}
  if(section==='account-data'){
   const copy=await readWriteCopy().catch(()=>null);
   if(!alive()||serial!==profileSerial)return;
   const stash=!copy?.locked&&copy?.ownerId===user.id&&Array.isArray(copy?.conflictStash)?copy.conflictStash:[];
   const conflictMarkup=stash.length?`<section class="mm-group account-conflict-menu"><button type="button" class="mm-row" data-export-conflicts><span>${escape(m('accountCloud.conflictStash.export',{count:stash.length}))}</span></button><button type="button" class="mm-row" data-clear-conflicts><span>${escape(m('accountCloud.conflictStash.clear'))}</span></button></section><p class="account-data-note">${escape(m('accountCloud.conflictStash.note'))}</p>`:'';
   root.innerHTML=`<section class="mm-group account-data-menu">${moreRow('bulk-delete',m('accountCloud.bulk.title'))}${moreRow('delete-account',m('accountCloud.bulk.account'))}</section><p class="account-data-note">${m('accountCloud.bulk.accountNote')}</p>${conflictMarkup}`;
   const exportBtn=root.querySelector('[data-export-conflicts]');
   if(exportBtn)exportBtn.onclick=()=>{
    const blob=new Blob([JSON.stringify({exportedAt:new Date().toISOString(),count:stash.length,skippedChanges:stash},null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob),link=document.createElement('a');
    link.href=url;link.download=`nourishing-skipped-offline-changes-${new Date().toISOString().slice(0,10)}.json`;
    link.click();setTimeout(()=>URL.revokeObjectURL(url),0);
   };
   const clearBtn=root.querySelector('[data-clear-conflicts]');
   if(clearBtn)clearBtn.onclick=async()=>{
    await clearConflictStash(copy.ticket).catch(()=>{});
    if(alive()&&serial===profileSerial)await profile(user);
   };
   return;
  }
  if(section==='bulk-delete'){
   bulk?.dispose();
   bulk=mountBulkDiaryDeletion({root,ownerId:user.id,timeZone:user.profile.timeZone||Intl.DateTimeFormat().resolvedOptions().timeZone,request:accountNetwork});
   return;
  }
  const zone=user.profile.timeZone==='UTC'?Intl.DateTimeFormat().resolvedOptions().timeZone:user.profile.timeZone;
  const landing=embedded&&section==='account';
  const identityRow=(kind,label,action,value='')=>`<button type="button" class="account-row" data-account-edit="${kind}" aria-label="${m(action)}"><span>${m(label)}</span><span class="muted">${escape(value)}</span>${landing?moreIcon('chevron-right','mm-chevron'):'<span aria-hidden="true">&#8250;</span>'}</button>`;
  const identityRows=identityRow('name','settings.name','accountCloud.editName',user.name)+
    identityRow('email','clients.email','accountCloud.changeEmail',user.email)+
    identityRow('password',landing?'accountCloud.changePassword':'accountCloud.password','accountCloud.changePassword',landing?'':'••••••••');
  const verification=`<p class="account-verification">${user.emailVerified?m("accountCloud.emailVerified"):m("accountCloud.emailNotVerified")}</p>${user.emailVerified?'':`<button class="secondary" id="verify">${m("accountCloud.sendVerificationEmail")}</button>`}`;
  const preferences=`<form><label>${m("reminders.zone")}<input name="timeZone" value="${escape(zone)}" required maxlength="100"></label><label>${m("mobileWeightGoal.units")}<select name="units"><option value="metric">${m("accountCloud.metricUnits")}</option><option value="imperial">${m("accountCloud.imperial")}</option></select></label><button>${m("accountCloud.saveSettings")}</button></form>`;
  const signout=`<button class="secondary signout" id="signout">${m(landing?"accountCloud.logOut":"accountCloud.signOut")}</button>`;
  if(landing){
    root.innerHTML=`<section class="account-landing-list mm-group account-identity">${identityRows}${moreRow('account-data',coreText('more.accountData'))}${moreRow('notifications',coreText('more.notifications'))}</section>${signout}${user.emailVerified?'':verification}${notice()}`;
  }else{
    root.innerHTML=`<h1>${m("mobileMore.account")}</h1>${installButton()}<section class="card account-identity">${identityRows}${verification}</section>${preferences}${notice()}${signout}<button type="button" class="delete-account" id="delete-account">${m("accountCloud.deleteAccount")}</button>`;
  }
  const onQueueName=embedded&&isBackgroundWritesRunning()?async name=>{
   const {ticket}=await readDeviceCache(accountDisplayKey);
   if(!ticket||ticket.ownerId!==user.id)return null;
   const next=accountDisplay({...user,name});
   await queueBackgroundWrite('/api/account/update',{kind:'name',name},{responses:{[accountDisplayKey]:next}},ticket);
   await cacheAccountDisplay(next,ticket);
   return next;
  }:null;
  editor?.dispose();editor=createAccountEditor({root,request:api,onQueueName,onSaved:async identity=>{await profile({...user,...identity});}});
  for(const button of root.querySelectorAll('[data-account-edit]'))button.onclick=()=>editor.open(button.dataset.accountEdit,user,button);
  refreshInstallButton();
  const form=root.querySelector(':scope > form');
  if(form)form.elements.units.value=user.profile.units;
  if(!embedded){const diaryLink=document.createElement('a');diaryLink.href='/diary';diaryLink.textContent='‹ '+m('accountCloud.backToDiary');diaryLink.className='links';root.prepend(diaryLink);}
  if(form)form.onsubmit=e=>{e.preventDefault();busy(form,async()=>{
   const body=Object.fromEntries(new FormData(form));
   if(isBackgroundWritesRunning()){
    const {ticket}=await readDeviceCache(accountDisplayKey);
    if(ticket&&ticket.ownerId===user.id){
     const next=accountDisplay({...user,profile:{...user.profile,...body}});
     await queueBackgroundWrite('/api/profile',body,{responses:{[accountDisplayKey]:next}},ticket,{method:'PUT'});
     await cacheAccountDisplay(next,ticket);
     user={...user,profile:{...user.profile,...body}};
     return;
    }
   }
   await api('/api/profile',body,'PUT');
  });};
  const verify=root.querySelector('#verify');if(verify)verify.onclick=()=>busy(verify.parentElement,async()=>{await api('/api/auth/verification',{});message(m("accountCloud.verificationEmailSent"));});
  root.querySelector('#delete-account')?.addEventListener('click',deletion.open);
  root.querySelector('#signout').onclick=()=>busy(root,async()=>{if(!await leaveOfflineAccount(root))return;await disconnectCurrentPush();await api('/api/auth/logout',{});user=null;root.replaceChildren();location.replace('/login');});
  if(['name','email','password'].includes(initialAction)){const action=initialAction;initialAction=null;root.querySelector(`[data-account-edit="${action}"]`).click();}
}
const mode=embedded?'account':location.pathname.slice(1);
// Appwrite serves this static root before Astro's catch-all route.
if(['register','login','forgot-password','reset-password'].includes(mode))accountForm(mode);else if(mode==='verify-email')verification();else profile();

window.addEventListener('pagehide',()=>{deletion.dispose();editor?.dispose();bulk?.dispose();bulk=null;},{signal:lifetime.signal});
window.addEventListener('pageshow',event=>{if(event.persisted&&(mode==='account'||mode==='')){deletion=createAccountDeletion({root,request:api,onSignIn:()=>accountForm('login'),beforeDelete:()=>leaveOfflineAccount(root)});profile();}},{signal:lifetime.signal});
return {back(){const dialog=root.querySelector('dialog[open]');if(dialog){dialog.dispatchEvent(new Event('cancel',{cancelable:true}));return true;}return false;},dispose(){disposed=true;profileSerial++;lifetime.abort();deletion.dispose();editor?.dispose();bulk?.dispose();bulk=null;root.replaceChildren();root.classList.remove('account-surface');}};
}
