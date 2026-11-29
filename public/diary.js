import {captureDeviceOwner} from './device-cache.js';
import {withDiaryWorkspace} from './diary-preparation.js';
import './client-errors.js';
import './pwa.js';
import {startBackgroundWrites,onBackgroundWriteStatus} from './background-writes.js';
import {localDiaryView} from './local-engine.js';
import {pushBackHandler} from './back-history.js';
import {startDeviceSync,warmDeviceViews} from './device-sync.js';
import {startPrivateImages} from './private-images.js';
import {sameDiarySnapshot} from './diary-snapshot.js';
import {uiLanguage,applyAppLanguage} from './app-language.js';
import {coreText} from './core-cloud-messages.js';
import {applyFontPreferences} from './font-presentation.js';
import {MobileDiaryCalendar} from './snapshot-source/mobile-diary-calendar.js';
import {mountTargets} from './targets.js';
import {createAppShell,createStatusBanner} from './app-shell.js';
import {mountMore} from './more.js';
import {openDiarySession} from './diary-startup.js';
import {createDiaryTools} from './diary-tools.js';
import {openSelectionNutrition} from './meal-nutrition.js';
import {openDiaryShare} from './diary-sharing.js';
import {mountRepeats} from './repeats.js';
import {escape as e} from './html.js';
import {request,readDiaryCalendarMonth,clearPending,queueCommand} from './diary-api.js';
import {mountLibrary} from './library.js';
import {mountNutrition} from './nutrition.js';
import {applyTheme} from './appearance.js';
import {mountWaterSettings} from './water.js';
import {waterText} from './water-messages.js';
import {moreBackHeader} from './more-source/menu-view.js';
import {createSheetHost,icons,TAB_ROUTES} from './shell-host.js';
import {formatDate,today,normalizeDiaryResult,renderDiaryPage} from './diary-screen.js';
import {createDiaryFlows} from './diary-flows.js';

const page=document.querySelector('#page');
const foodLoadBanner=createStatusBanner(page,'diary-food-load-error');
const dateBar=document.querySelector('#diary-date');
const sheet=document.querySelector('#sheet');
const content=document.querySelector('#sheet-content');
const notice=document.querySelector('#notice');
const headerRoot=document.querySelector('.app-header');
const shell=createAppShell({headerRoot,dateBar,navigation:document.querySelector('.app-nav')});
const sheetHost=createSheetHost({sheet,content,dateBar});
const {show,close,header}=sheetHost;

let diaryCalendar=null;
let view='diary';
let library=null;
let nutrition=null;
let dashboardPosition;
let more=null;
let summaryPanel=null;
let disposeRowSwipe=null;
let waterPanel=null;
let diaryTargets=null;
let account;
let accountReady=false;
let pendingDiaryAction=null;
let date=today();
let diary=null;
let loadId=0;
let requestedDiaryDate;
let selectedDiaryGroup=null;
let diaryDetailBack=null;
let repeatsBackHandle=null;

const selectTab=id=>shell.select(id);

function returnToDiaryWithFoodError(){
 close();
 navigate('diary');
 foodLoadBanner.show(coreText('diary.foodLoadError'));
}

const flows=createDiaryFlows({
 page,
 content,
 notice,
 sheetHost,
 getDiary:()=>diary,
 setDiary:next=>{diary=next;},
 getDate:()=>date,
 setDate:next=>{date=next;},
 getView:()=>view,
 setView:next=>{view=next;},
 getAccount:()=>account,
 getSelectedDiaryGroup:()=>selectedDiaryGroup,
 getLibrary:()=>library,
 getSummaryPanel:()=>summaryPanel,
 setPendingDiaryAction:fn=>{pendingDiaryAction=fn;},
 render,
 load,
 leaveView,
 selectTab,
 navigate,
 openRepeatsView,
 returnToDiaryWithFoodError,
});

const diaryTools=createDiaryTools({
 diary:()=>diary,
 date:()=>date,
 show,
 close,
 header,
 content,
 render,
 onChange:load,
 onComplete:toggleCompleteDay,
 onReport:()=>navigate('discover','report',date),
 onShare:()=>{const share=openDiaryShare(diary,{show,header,content});sheetHost.setCleanup(Object.assign(share.dispose,{back:share.back}));},
 onMealAction:flows.mealAction,
 openEntry:(kind,id)=>flows.edit({kind,id}),
 onNutrition:selection=>openSelectionNutrition({selection,energyUnit:diary.energyUnit,show,header,content}),
});

onBackgroundWriteStatus(event=>{
 if(event.saved||event.discarded)void load({reuseUnchanged:true});
});

async function load({reuseUnchanged=false,selectedDate}={}){
 const id=++loadId;
 const day=selectedDate??date;
 const ticket=captureDeviceOwner();
 requestedDiaryDate=selectedDate;
 const current=()=>id===loadId&&(!selectedDate||view==='diary');
 const showDay=result=>{
  if(selectedDate)date=selectedDate;
  notice.textContent='';
  applyDiary(result);
 };
 const selectedDayCopy=hydrate=>withDiaryWorkspace(
  ({state})=>localDiaryView(day,diary??{},state),()=>null,{ticket,hydrate},
 );
 notice.textContent='';
 page.setAttribute('aria-busy','true');
 try{
  if(!accountReady){
   account=await openDiarySession({
    onAccount:value=>{
     account=value;
     more?.setIdentity(value.name);
    },
   });
   accountReady=true;
   startDeviceSync(account.id);
   startBackgroundWrites();
   startPrivateImages();
  }
  if(selectedDate&&ticket){
   const retained=await selectedDayCopy(false);
   if(!current()||document.querySelector('dialog[open]'))return;
   if(retained)showDay(retained);
  }
  const result=await request('/api/diary?date='+day,undefined,undefined,{
   owner:ticket,
   onRefresh:next=>{
    if(!current()||document.querySelector('dialog[open]'))return;
    showDay(next);
   },
  });
  if(!current())return;
  // Revalidate the current in-memory snapshot without replacing live controls.
  // A pending editor keeps its captured revision; its save still uses the server guard.
  if(reuseUnchanged&&(sameDiarySnapshot(diary,result)||document.querySelector('dialog[open]')))return;
  showDay(result);
 }catch(error){
  // The response cache may have been invalidated by a completed save. The
  // retained account snapshot still owns the diary, including pending edits.
  if(!current()||error.name==='AbortError'||error.status===401)return;
  const transient=!error.status||[408,409,429].includes(error.status)||error.status>=500;
  let retained;
  try{
   retained=selectedDate?await selectedDayCopy(transient):await localDiaryView(day,diary??{});
  }catch(failure){
   if(failure.name==='AbortError'||failure.status===401)return;
  }
  if(!current())return;
  if(retained){
   if(!selectedDate||!document.querySelector('dialog[open]'))showDay(retained);
   return;
  }
  notice.textContent=error.message;
  if(view==='diary'&&!reuseUnchanged){
   page.innerHTML=`<p class="empty"><button type="button" data-reload>${e(coreText('retry'))}</button></p>`;
  }
 }finally{
  if(id===loadId){
   page.setAttribute('aria-busy','false');
   requestedDiaryDate=undefined;
  }
 }
}

function applyDiary(result){
 warmDeviceViews(date);
 diary=normalizeDiaryResult(result);
 const nextLanguage=result.presentation?.settings?.appLanguage??'en';
 const languageChanged=uiLanguage()!==nextLanguage;
 applyAppLanguage(nextLanguage);
 shell.refreshLanguage();
 if(languageChanged)more?.refreshLanguage();
 applyTheme(result.theme);
 applyFontPreferences(result.presentation?.settings);
 if(view==='diary')render();
 if(pendingDiaryAction){
  const pending=pendingDiaryAction;
  pendingDiaryAction=null;
  pending();
 }
}

function leaveView(){
 diaryDetailBack?.release();diaryDetailBack=null;
 foodLoadBanner.clear();
 flows.disposeViewTransient();
 if(requestedDiaryDate){
  loadId++;
  requestedDiaryDate=undefined;
  page.setAttribute('aria-busy','false');
 }
 diaryTargets?.dispose();diaryTargets=null;
 waterPanel?.dispose();waterPanel=null;
 diaryCalendar?.close();
 diaryTools.reset();
 if(repeatsBackHandle){
  repeatsBackHandle.release();
  repeatsBackHandle=null;
 }
 summaryPanel?.dispose();summaryPanel=null;
 disposeRowSwipe?.();disposeRowSwipe=null;
 library?.dispose();library=null;
 nutrition?.dispose();nutrition=null;
 more?.dispose();more=null;
 headerRoot.replaceChildren();
}

function render(){
 disposeRowSwipe?.();disposeRowSwipe=null;
 summaryPanel?.dispose();
 ({summaryPanel,disposeRowSwipe}=renderDiaryPage({
  page,
  dateBar,
  diary,
  date,
  account,
  selectedDiaryGroup,
  icons,
  diaryTools,
  selectTab,
  onSummaryAction:flows.summaryAction,
  onGroupSelect:value=>{selectedDiaryGroup=value;},
 }));
}

async function switchDiaryDate(nextDate){
 diaryTools.reset();
 return load({reuseUnchanged:true,selectedDate:nextDate});
}

function openDiaryCalendar(){
 diaryCalendar?.close();
 diaryCalendar=new MobileDiaryCalendar({
  date,
  language:uiLanguage(),
  loadMonth:readDiaryCalendarMonth,
  onChoose:value=>{void switchDiaryDate(value);},
  onClose:()=>{diaryCalendar=null;},
 });
}

function shiftDiaryDate(delta){
 const d=new Date((requestedDiaryDate??date)+'T12:00:00');
 d.setDate(d.getDate()+delta);
 return switchDiaryDate(formatDate(d));
}

async function toggleCompleteDay(){
 if(!diary)return;
 const targetDate=date,nextCompleted=!diary.completed;
 await queueCommand(diary.revision,'day.complete',{date:targetDate,completed:nextCompleted});
 diary={...diary,completed:nextCompleted};
 if(view==='diary')render();
}

function handleRecordRowClick(target){
 const ref=target.closest('[data-diary-record]');
 if(!ref)return;
 const collection=ref.dataset.collection,id=ref.dataset.id;
 const row=diary[collection]?.find(item=>item.id===id);
 if(!row)return;
 const open=()=>{
  if(collection==='notes')return flows.recordEditor('note',row);
  if(collection==='biometrics')return flows.recordEditor('biometric',row);
  return row.kind==='exercise'?flows.recordEditor('exercise',row):flows.edit({entry:row});
 };
 return (target.hasAttribute('data-md-context')||target.hasAttribute('data-md-swipe-options'))?diaryTools.recordMenu(collection,id,open):open();
}

function openRepeatsView(initialDraft){
 leaveView();
 view='repeats';
 selectTab('foods-tab');
 repeatsBackHandle=pushBackHandler(()=>{
  if(view!=='repeats')return;
  repeatsBackHandle=null;
  navigate('foods');
 });
 library=mountRepeats({
  initialDraft,
  page,
  headerRoot,
  onExit:()=>{
   if(repeatsBackHandle){
    const handle=repeatsBackHandle;
    repeatsBackHandle=null;
    handle.release();
   }
   navigate('foods');
  },
  show,close,header,content,
  date:()=>date,
  onChange:load,
 });
}

function handleDocumentClick(event){
 const target=event.target.closest('button');
 if(!target)return;
 const action=target.dataset.action;

 if(target.hasAttribute('data-md-calendar'))return openDiaryCalendar();
 if(target.hasAttribute('data-diary-menu'))return diaryTools.menu();
 if(target.dataset.toolGroup){
  event.preventDefault();
  return diaryTools.groupMenu(target.dataset.toolGroup);
 }
 if(target.dataset.diaryTool&&target.closest('.diary-selection-header'))return diaryTools.action(target.dataset.diaryTool);
 if(target.dataset.diaryNutrient)return flows.openDiaryNutrient(target.dataset.diaryNutrient);
 if(target.hasAttribute('data-reload'))return load();
 if(target.hasAttribute('data-note'))return flows.recordEditor('note');
 if(target.dataset.recordId){
  const kind=target.dataset.recordKind;
  return flows.recordEditor(kind,diary[kind==='note'?'notes':'biometrics'].find(r=>r.id===target.dataset.recordId));
 }
 if(target.id==='add-food')return flows.openAddMenu();
 if(action==='prev-day'||action==='next-day')return shiftDiaryDate(action==='prev-day'?-1:1);
 if(action==='complete-day')return toggleCompleteDay(target);
 if(action==='add-food'||action==='group-quick-add')return flows.handleGroupQuickAdd(target,event,action);
 if(target.hasAttribute('data-md-delete')){
  const row=target.closest('[data-diary-record]');
  if(row&&!diary.completed)return diaryTools.removeRecord(row.dataset.collection,row.dataset.id);
 }
 if(['edit-entry','edit-note','edit-biometric'].includes(action)||target.hasAttribute('data-md-context')||target.hasAttribute('data-md-swipe-options')){
  return handleRecordRowClick(target);
 }
 if(Object.hasOwn(TAB_ROUTES,target.id))return navigate(TAB_ROUTES[target.id]);
 if(target.dataset.foodInsight)return flows.openInsights(target.dataset.foodInsight);
 if(target.hasAttribute('data-library-repeats'))return openRepeatsView();
}

document.addEventListener('change',event=>{diaryTools.change(event);});
document.addEventListener('click',handleDocumentClick);
document.addEventListener('click',event=>{
 if(diaryTools.toggleRow(event.target)){
  event.preventDefault();
  event.stopImmediatePropagation();
 }
},true);

function navigate(next,initialTab='dashboard',reportDate){
 if(!diary){
  pendingDiaryAction=()=>navigate(next,initialTab,reportDate);
  return;
 }
 leaveView();
 view=next;
 window.scrollTo(0,0);
 const common={
  page,headerRoot,
  date:()=>date,
  show,close,header,content,
  onChange:load,
  onDiary:nextDate=>{date=nextDate;return navigate('diary');},
 };
 if(next==='diary'){
  selectTab('diary-tab');
  const reuseUnchanged=diary?.date===date;
  if(reuseUnchanged)render();
  return load({reuseUnchanged});
 }
 if(next==='nutrient-targets'||next==='water'){
  diaryDetailBack=pushBackHandler(()=>{
   if(diaryTargets?.back()||waterPanel?.back())return 'keep';
   diaryDetailBack=null;
   navigate('diary');
  });
 }
 if(next==='nutrient-targets'){
  selectTab('diary-tab');dateBar.hidden=true;headerRoot.hidden=false;
  diaryTargets=mountTargets({...common,rootScreen:'nutrients',onExit:()=>navigate('diary')});
  return;
 }
 if(next==='water'){
  selectTab('diary-tab');dateBar.hidden=true;headerRoot.hidden=false;
  headerRoot.innerHTML=moreBackHeader(waterText('settings'));
  waterPanel=mountWaterSettings({root:page,settings:diary.presentation.settings,groups:diary.groups,onSave:async patch=>{await queueCommand(diary.revision,'display.save',patch);await load({reuseUnchanged:true});}});
  headerRoot.querySelector('[data-more-back]').onclick=()=>{if(!waterPanel?.back())navigate('diary');};
  return;
 }
 if(next==='foods'){
  selectTab('foods-tab');
  library=mountLibrary({...common,onFoodLoadError:returnToDiaryWithFoodError,openEntry:(kind,id)=>flows.edit({id,kind})});
  return;
 }
 if(next==='more'){
  selectTab('settings-tab');
  more=mountMore({
   ...common,
   identity:account?.name,
   onAccount:value=>{account={...account,...value};},
   onFoods:()=>navigate('foods'),
   onDiscover:tab=>navigate('discover',tab),
  });
  return;
 }
 selectTab('discover-tab');
 if(dashboardPosition?.date!==date||dashboardPosition?.ownerId!==account?.id){
  dashboardPosition={date,ownerId:account?.id,top:0};
 }
 nutrition=mountNutrition({
  dashboardPosition,
  ...common,
  mode:'discover',
  initialTab,
  reportDate,
  onSuggest:day=>{
   date=day;
   return flows.openInsights('suggestions',day);
  },
 });
}

window.addEventListener('pagehide',()=>{
 flows.disposeAll();
 diaryTools.dispose();
 loadId++;
 leaveView();
 view='diary';
 pendingDiaryAction=null;
 clearPending();
 diary=null;
 close();
 page.replaceChildren();
});

window.addEventListener('pageshow',event=>{
 if(event.persisted)load();
});

load();
