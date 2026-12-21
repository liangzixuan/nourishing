import {hasAppBack,pushBackHandler,requestAppBack} from './back-history.js';
import {enableDialogLightDismiss} from './dialog-light-dismiss.js';
import {activeOverlay,bindEdgeNavigation,dismissOverlay} from './edge-navigation.js';
import {t} from './app-language.js';
import {escape as e} from './html.js';

const svg=path=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;

export const icons=Object.freeze({
 check:svg('<circle cx="12" cy="12" r="9"/><path d="m7.5 12 3 3 6-6"/>'),
 back:svg('<path d="m15 5-7 7 7 7"/>'),
 chevron:svg('<path d="m9 5 7 7-7 7"/>'),
 more:svg('<circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>'),
 plus:svg('<path d="M12 5v14M5 12h14"/>'),
 close:svg('<path d="m6 6 12 12M18 6 6 18"/>'),
 food:svg('<path d="M5 3v7m4-7v7m-4-4h4M7 10v11M18 3v18m0-18c-4 3-4 9 0 9"/>'),
});

export const TAB_ROUTES=Object.freeze({
 'discover-tab':'discover',
 'settings-tab':'more',
 'foods-tab':'foods',
 'diary-tab':'diary',
});

// Shared across bundled and dynamically imported modules so sheet panels run
// deterministic teardown on show/close instead of allocating MutationObservers.
const managedHosts=(globalThis[Symbol.for('nourishing.sheetCleanup')]??=new WeakMap());

export function registerSheetCleanup(content,root,dispose){
 const cleanups=content?managedHosts.get(content):null;
 if(cleanups){
  cleanups.add(dispose);
  return ()=>cleanups.delete(dispose);
 }
 if(!content||typeof MutationObserver!=='function')return ()=>{};
 const observer=new MutationObserver(()=>{if(!root?.isConnected){observer.disconnect();dispose();}});
 observer.observe(content,{childList:true,subtree:true});
 return ()=>observer.disconnect();
}

function runCleanup(cleanup){
 if(typeof cleanup==='function')cleanup();
 else cleanup?.dispose?.();
}

export function createSheetHost({sheet,content,dateBar}){
 const cleanups=new Set();
 managedHosts.set(content,cleanups);

 let activeCleanup=null;
 let searchId=0;
 let sheetBackHandle=null;
 let pointerAddTrigger=null;

 function drainCleanups(){
  const current=activeCleanup;
  activeCleanup=null;
  runCleanup(current);
  if(cleanups.size){
   const pending=[...cleanups];
   cleanups.clear();
   for(const fn of pending)fn();
  }
 }

 function handleSheetBack(){
  if(!sheet.open)return;
  dismissOverlay(activeOverlay()??sheet);
  if(sheet.open)return 'keep';
 }

 function show(html){
  drainCleanups();
  searchId++;
  content.innerHTML=html;
  if(!sheet.open){
   // Typing in the dialog can make the browser draw a keyboard ring when it restores focus.
   pointerAddTrigger=document.activeElement?.matches('#add-food:not(:focus-visible)')?document.activeElement:null;
   sheet.showModal();
   if(!sheetBackHandle)sheetBackHandle=pushBackHandler(handleSheetBack);
  }
  sheet.scrollTop=0;
 }

 function close(){
  drainCleanups();
  searchId++;
  if(sheetBackHandle){
   const handle=sheetBackHandle;
   sheetBackHandle=null;
   handle.release();
  }
  if(sheet.open)sheet.close();
  if(pointerAddTrigger&&document.activeElement===pointerAddTrigger)pointerAddTrigger.blur();
  pointerAddTrigger=null;
  content.replaceChildren();
 }

 const header=title=>
  `<header class="sheet-header"><button type="button" class="icon-button" data-close aria-label="${e(t('mobileNutrientDetail.close'))}">${icons.close}</button><h2 id="sheet-title">${e(title)}</h2></header>`;

 function requestSheetExit(){
  if(sheet.dispatchEvent(new Event('nourishing-before-exit',{cancelable:true})))close();
 }

 function edgeBack(){
  const overlay=activeOverlay();
  if(overlay)dismissOverlay(overlay);
  else if(window.dispatchEvent(new CustomEvent('nourishing-back',{cancelable:true})))requestAppBack();
 }

 enableDialogLightDismiss(sheet,requestSheetExit,{
  canDismiss:()=>sheet.dispatchEvent(new Event('nourishing-before-exit',{cancelable:true})),
 });
 sheet.addEventListener('click',event=>{
  if(event.target.closest('[data-close]'))close();
 });
 sheet.addEventListener('close',()=>{
  if(!sheet.open&&(sheetBackHandle||activeCleanup||cleanups.size||content.childNodes.length))close();
 });

 sheet.addEventListener('cancel',event=>{
  if(event.target!==sheet)return;
  event.preventDefault();
  // Escape dismisses the target sheet. An edge Back steps through its settings.
  const source=event.detail?.destination==='back'?'back':'cancel';
  if(!activeCleanup?.back?.(source))requestSheetExit();
 });

 bindEdgeNavigation({
  inside:()=>Boolean(activeOverlay()||hasAppBack()||dateBar.querySelector('details[open]')),
  back:edgeBack,
 });

 return {
  show,
  close,
  header,
  setCleanup(cleanup){activeCleanup=cleanup??null;},
  getCleanup(){return activeCleanup;},
  getSearchId(){return searchId;},
  isOpen(){return sheet.open;},
 };
}
