import {readDeviceCache} from './device-cache.js';
import {localLibraryItem,localDiaryView} from './local-engine.js';
import {defaultDiaryGroup,defaultDiaryQuickAddAction} from './local-diary-projection.js';
import {t} from './app-language.js';
import {coreText} from './core-cloud-messages.js';
import {mountTargetsSheet} from './targets.js';
import {mountFoodCopy} from './food-copy.js';
import {mountFoodEntry} from './food-entry.js';
import {AddMenu,openGroupAddMenu} from './add-menu-source/add-menu.js';
import {openDiaryTargetsSummary} from './diary-targets-summary.js';
import {openDiarySummaryAction} from './diary-summary-actions.js';
import {mountTextLog} from './text-log.js';
import {openNutrientDetail} from './nutrient-detail.js';
import {openBarcode} from './barcode.js';
import {openEntryAdjustment} from './entry-adjustments.js';
import {openMealNutrition} from './meal-nutrition.js';
import {openFoodInsights} from './food-insights.js';
import {mountPhotoLog} from './photo-log.js';
import {mountRecordEditor} from './records.js';
import {escape as e} from './html.js';
import {request,command,queueCommand,queuePhoto} from './diary-api.js';
import {mountFoodPicker} from './food-picker.js';
import {openFastingAction} from './fasting.js';
import {dismissWaterHint,waterPolicy,newestWaterEntry,openWaterAmount,openWaterMenu} from './water.js';
import {today,applyOptimisticEntry,applyOptimisticPhotoEntries} from './diary-screen.js';

const SELECTION_KIND_MAP={catalog:'food',foods:'food',recipes:'recipe',meals:'meal'};

export function createDiaryFlows({
 page,
 content,
 notice,
 sheetHost,
 getDiary,
 setDiary,
 getDate,
 setDate,
 getView,
 setView,
 getAccount,
 getSelectedDiaryGroup,
 getLibrary,
 getSummaryPanel,
 setPendingDiaryAction,
 render,
 load,
 leaveView,
 selectTab,
 navigate,
 openRepeatsView,
 returnToDiaryWithFoodError,
}){
 const {show,close,header,setCleanup,getCleanup,getSearchId,isOpen}=sheetHost;
 let group=defaultDiaryGroup;
 let addMenu=null;
 let groupAddMenu=null;
 let diaryFastingAction=null;
 let waterMenu=null;
 let waterAmount=null;

 function runAddAction(kind,initialGroup){
  const diary=getDiary();
  const selectedDiaryGroup=getSelectedDiaryGroup();
  group=initialGroup??(getView()==='diary'&&diary.groups.includes(selectedDiaryGroup)?selectedDiaryGroup:defaultDiaryGroup);
  initialGroup=group;
  const actions={
   food:search,
   photo:()=>photoLog(initialGroup),
   voice:()=>textLog(initialGroup),
   barcode:()=>barcode(),
   suggest:()=>openInsights('suggestions',getDate(),initialGroup),
   fast:()=>{diaryFastingAction?.dispose();diaryFastingAction=openFastingAction({page,initialAction:'new',onChange:()=>load({reuseUnchanged:true})});},
   biometric:()=>recordEditor('biometric',undefined,initialGroup),
   note:()=>recordEditor('note',undefined,initialGroup),
   exercise:()=>recordEditor('exercise',undefined,initialGroup),
  };
  return actions[kind]();
 }

 function handleGroupQuickAdd(target,event,action){
  const diary=getDiary();
  group=target.dataset.group??defaultDiaryGroup;
  if(target.dataset.foodCategory==='custom')return search(null,{initialCategory:'custom'});
  const shortcut=action==='group-quick-add'?diary.presentation.groupQuickAdd[group]??defaultDiaryQuickAddAction:'food';
  if(shortcut==='all'){
   const initialGroup=group;
   groupAddMenu?.close(false);
   groupAddMenu=openGroupAddMenu(target,event,kind=>runAddAction(kind,initialGroup));
   return;
  }
  return runAddAction(shortcut,group);
 }

 function openAddMenu(){
  const diary=getDiary();
  if(!diary){
   setPendingDiaryAction(openAddMenu);
   return;
  }
  close();
  addMenu?.dispose();
  addMenu=new AddMenu({
   preferences:diary.presentation?.settings?.addMenu,
   includeFast:getView()!=='diary',
   onSave:async value=>{
    const current=getDiary();
    if(current.presentation?.settings)current.presentation.settings.addMenu=structuredClone(value);
    const {ticket}=await readDeviceCache('/api/diary');
    if(ticket){
     await queueCommand(current.revision,'addMenu.save',{addMenu:value},{ticket});
     void load({reuseUnchanged:true}).catch(()=>{});
    }else{
     await command(current.revision,'addMenu.save',{addMenu:value});
     await load();
    }
   },
   onSelect:kind=>runAddAction(kind),
  });
 }

 function openInsights(mode='suggestions',day=getDate(),initialGroup){
  return openFoodInsights({
   mode,initialGroup,
   date:()=>day,
   show,close,header,content,
   onAdd:(_kind,id,quantity)=>edit({id,kind:'food',quantity}),
   onAdded:load,
   onPreferences:load,
  });
 }

 async function mealAction(action,entry){
  const diary=getDiary();
  if(action==='repeat'){
   close();openRepeatsView({mealId:entry.mealId,amount:entry.amount??1,quantity:entry.quantity,unit:entry.unit,group:entry.group,time:entry.time,startDate:entry.date});return;
  }
  if(action==='original'||action==='copy-edit'){
   navigate('foods');await getLibrary()?.openItem('meal',entry.mealId,undefined,{copy:action==='copy-edit'});return;
  }
  if(action==='adjust')return openEntryAdjustment({kind:'meal',revision:diary.revision,date:entry.date,id:entry.id,show,close,header,content,onSave:load});
  if(action==='nutrition')return openMealNutrition({entry,energyUnit:diary.energyUnit,show,header,content});
 }

 function sourceTargets(){
  setCleanup(mountTargetsSheet({date:getDate,show,close,header,content,onChange:load}));
 }

 function openCustomWaterSheet(){
  waterAmount?.close();
  waterAmount=openWaterAmount({policy:waterPolicy(getDiary()),onAdd:amount=>SUMMARY_ACTIONS.water({amount,refresh:false}),onAdded:()=>load({reuseUnchanged:true})});
 }

 function showTargetsSummary(initialId){
  const diary=getDiary(),date=getDate(),selection=getSummaryPanel()?.context();
  const targetDiary=selection?.entryIds?{...diary,summary:{...selection.chartSummary,diaryDisplay:selection.diaryDisplay}}:diary;
  openDiaryTargetsSummary({diary:targetDiary,today:today(),initialId,show,close,content,onOpen(screen,id){
   const returnToSummary=()=>{showTargetsSummary(id);return true;};
   if(screen==='report'){close();navigate('discover','report',date);return;}
   if(screen==='sources'){
    const panel=openNutrientDetail({nutrient:id,date,entryIds:selection?.entryIds??null,show,content,
     header:title=>header(title).replace('data-close','data-return-targets'),
     onReport:day=>{close();navigate('discover','report',day);},
    });
    content.querySelector('[data-return-targets]').onclick=returnToSummary;
    setCleanup(Object.assign(()=>panel.dispose(),{back:returnToSummary}));
    return;
   }
   const panel=mountTargetsSheet({date:getDate,show,close:returnToSummary,header,content,onChange:load,initialScreen:screen});
   setCleanup(Object.assign(()=>panel(),{back:source=>panel.back(source)||returnToSummary()}));
  }});
 }

 const SUMMARY_ACTIONS={
  'targets-summary':({id})=>showTargetsSummary(id),
  'nutrient-targets':()=>navigate('nutrient-targets'),
  water:async input=>{
   const diary=getDiary(),targetDate=getDate(),entryTime=new Date().toTimeString().slice(0,5),policy=waterPolicy(diary);
   const selectedDiaryGroup=getSelectedDiaryGroup();
   await queueCommand(diary.revision,'water.add',{date:targetDate,time:entryTime,group:policy.group??(diary.groups.includes(selectedDiaryGroup)?selectedDiaryGroup:defaultDiaryGroup),amount:input.amount??policy.containerMl});
   if(input.refresh!==false)await load({reuseUnchanged:true});
  },
  'water-custom':openCustomWaterSheet,
  'water-hint-close':({anchor})=>dismissWaterHint(anchor,getAccount()?.id),
  'water-menu':input=>{waterMenu?.close(false);waterMenu=openWaterMenu(input.anchor,action=>void summaryAction({action}),{completed:getDiary().completed});},
  'water-settings':()=>navigate('water'),
  'water-remove':async input=>{const diary=getDiary(),row=newestWaterEntry(diary);if(!row||row.id!==input.id)return;await queueCommand(diary.revision,'biometric.delete',{id:row.id});await load({reuseUnchanged:true});},
  'water-target':()=>{setCleanup(mountTargetsSheet({date:getDate,show,close,header,content,onChange:load,initialScreen:'nutrients',initialNutrient:'water'}));},
  'nutrient-contributors':input=>openNutrientDetail({
   nutrient:input.id,
   date:getDate(),
   entryIds:getSummaryPanel()?.context()?.entryIds??null,
   onReport:day=>{close();navigate('discover','report',day);},
   show,header,content,
  }),
 };

 async function summaryAction(input){
  if(Object.hasOwn(SUMMARY_ACTIONS,input.action))return SUMMARY_ACTIONS[input.action](input);
  const diary=getDiary();
  const summaryDiary=input.action==='mobile-diary-energy'
   ?{...diary,summary:getSummaryPanel()?.context()?.chartSummary??diary.summary}
   :diary;
  const cleanup=openDiarySummaryAction({
   ...input,
   diary:summaryDiary,
   date:getDate(),
   show,close,header,content,
   onChange:load,
   onTargets:sourceTargets,
   onReport:day=>navigate('discover','report',day),
  });
  if(typeof cleanup==='function')setCleanup(cleanup);
 }

 async function search(restore=null,{applied,selected,initialCategory}={}){
  const diary=getDiary();
  if(!diary)return;
  if(!diary.groups.includes(group))group=defaultDiaryGroup;
  show(`${header(t('diary.addFood'))}<div class="diary-picker"></div>`);
  const ownerTicket=readDeviceCache('/api/diary').then(result=>result.ticket);
  const currentTicket=async()=>{
   const [opened,{ticket:active}]=await Promise.all([ownerTicket,readDeviceCache('/api/diary')]);
   if(!opened||opened.ownerId!==getAccount().id||active?.ownerId!==opened.ownerId||active.epoch!==opened.epoch)throw Error(coreText('request.unavailable'));
   return opened;
  };
  const picker=mountFoodPicker(content.querySelector('.diary-picker'),{
   initialCategory,
   prepareCatalogDetails:true,
   onPick:(kind,id,{source,catalogFood})=>{
    const snapshot=picker.snapshot();
    return edit({id,kind,source,catalogFood,initialGroup:group,returnSearch:()=>search(snapshot)});
   },
   onBarcode:()=>searchBarcode('camera',picker.snapshot()),
   onBranded:()=>searchBarcode('search',picker.snapshot()),
   onBrandedPick:(item,snapshot)=>searchBarcode('lookup',snapshot,item),
   multi:{
    ownerId:getAccount().id,
    defaults:restore?.defaults??{date:getDate(),group,time:new Date().toTimeString().slice(0,5)},
    restore,
    onQueue:async(review,requestId)=>{
     const ticket=await currentTicket();
     const {input,result}=review;
     if(!result.projection)throw Error(coreText('request.unavailable'));
     await queueCommand(result.revision,'food.multi.add',{...input,reviewToken:result.reviewToken,confirmed:true},{
      ticket,requestId,projection:result.projection,
     });
     return input.destination.kind==='recipe'?{item:{kind:'recipe',id:requestId}}:{};
    },
    onEdit:async row=>{
     const snapshot=picker.snapshot();
     const serial=getSearchId();
     const kind=SELECTION_KIND_MAP[row.selection.kind];
     await currentTicket();
     const local=row.selection.kind==='catalog'?null:await localLibraryItem({kind,id:row.selection.id});
     const item=local??await request('/api/library/item?'+new URLSearchParams({kind,id:row.selection.id}));
     await currentTicket();
     if(serial!==getSearchId()||!isOpen())return;
     const openDetail=viewState=>{
      setCleanup(mountFoodEntry({
       item,
       draft:row.entry,
       date:getDate(),
       group,
       groups:getDiary().groups,
       revision:()=>getDiary().revision,
       show,close,content,
       viewState,
       onChange:load,
       onBack:()=>search(snapshot),
       onApply:value=>search(snapshot,{applied:value}),
       onCopy:kind==='food'?kept=>copyFood(item,()=>openDetail(kept)):undefined,
      }));
     };
     openDetail();
    },
    onSaved:async()=>{
     await load();
     close();
    },
   },
  });
  setCleanup(picker);
  await picker.ready;
  if(getCleanup()!==picker)return;
  if(applied)picker.applyEntry(applied);
  if(selected)picker.select(selected.row,selected.entry);
  picker.returnFromDetail();
 }

 function searchBarcode(mode,snapshot,initialLookup=null){
  const returnToSearch=()=>search(snapshot);
  setCleanup(openBarcode({
   mode,initialLookup,show,close,
   returnToPicker:returnToSearch,
   header,content,
   date:getDate,
   groups:getDiary().groups,
   group,
   onChange:load,
   revision:()=>getDiary().revision,
   ...(snapshot.multi.enabled?{onSelect:async(row,entry)=>search(snapshot,{selected:{row,entry}})}:{}),
  }));
 }

 async function edit({entry=null,id,kind,source='library',catalogFood,quantity,returnSearch,initialGroup=defaultDiaryGroup}={}){
  const itemId=id??entry?.foodId??entry?.recipeId??entry?.mealId;
  const itemKind=kind??(entry?.recipeId?'recipe':entry?.mealId?'meal':'food');
  if(!itemId){
   show(`${header(coreText('diary.entry'))}<p class="empty">${e(coreText('diary.unsupported'))}</p>`);
   return;
  }
  show(`${header(t('diary.food'))}<p class="empty">${e(coreText('loading'))}</p>`);
  const loading=content.querySelector('.empty');
  let item;
  try{
   const query=new URLSearchParams({kind:itemKind,id:itemId,...(entry?{entryId:entry.id}:{})});
   item=await localLibraryItem({kind:itemKind,id:itemId,entry,catalogFood})??await request('/api/library/item?'+query);
  }catch(error){
   if(!loading.isConnected||error.name==='AbortError')return;
   if(source==='library'&&(itemKind==='food'||itemKind==='recipe'))returnToDiaryWithFoodError();
   else loading.textContent=error.message;
   return;
  }
  if(loading.isConnected)foodEditor({item,entry,quantity,returnSearch,initialGroup});
 }

 function foodEditor({item,entry,quantity,returnSearch,viewState,initialGroup}){
  const parentLibrary=getLibrary();
  setCleanup(mountFoodEntry({
   item,entry,quantity,
   date:getDate(),
   group:initialGroup,
   groups:getDiary().groups,
   viewState,
   onCopy:item.kind==='food'
    ?kept=>copyFood(item,()=>foodEditor({item,entry,quantity,returnSearch,initialGroup,viewState:kept}))
    :undefined,
   revision:()=>getDiary().revision,
   show,close,content,
   onChange:async()=>{
    await load();
    if(getView()==='foods')await getLibrary()?.reload();
   },
   onOptimisticCommand:async({type,value,item:targetItem})=>{
    const current=getDiary();
    const queued=await queueCommand(current.revision,type,value,{projection:{entries:[{...value,name:targetItem?.resource?.name,facts:targetItem?.facts}],foods:targetItem?.kind==='food'?[targetItem.resource]:[]}});
    const latest=getDiary();
    if(latest){
     const next=applyOptimisticEntry(latest,getDate(),{type,value,item:targetItem,requestId:queued.requestId});
     setDiary(next);
     const projected=await localDiaryView(getDate(),next);
     if(projected)setDiary(projected);
     if(getView()==='diary')render();
    }
    if(type==='entry.add')parentLibrary?.entryAdded(value.date===today());
   },
   onBack:returnSearch??search,
   onAdjust:()=>openEntryAdjustment({
    kind:item.kind,
    revision:getDiary().revision,
    date:entry.date,
    id:entry.id,
    show,close,header,content,
    onSave:load,
    onBack:()=>edit({entry}),
   }),
   onConflict:async()=>{
    await load();
    if(!entry)return;
    const latest=getDiary().entries.find(row=>row.id===entry.id);
    if(latest)edit({entry:latest});
    else close();
   },
  }));
 }

 async function copyFood(item,onCancel){
  let selection=item.copySelection;
  if(!selection&&item?.resource?.id){
   try{
    const full=await request('/api/library/item?'+new URLSearchParams({kind:'food',id:item.resource.id}));
    selection=full.copySelection;
   }catch(error){
    notice.textContent=error.message;
    onCancel?.();
    return;
   }
  }
  setCleanup(mountFoodCopy({
   selection,show,content,onCancel,
   onSaved:async()=>{
    await load();
    if(getView()==='foods')await getLibrary()?.reload();
    close();
   },
  }));
 }

 function photoLog(initialGroup){
  const diary=getDiary();
  if(!diary)return;
  return mountPhotoLog({
   show,close,header,content,
   date:getDate,
   groups:diary.groups,
   initialGroup,
   save:payload=>queuePhoto(getDiary().revision,payload),
   onOptimisticSave:async({payload,rows:optimisticRows})=>{
    const queued=await queuePhoto(getDiary().revision,payload,{entries:optimisticRows,foods:optimisticRows.map(row=>row.food).filter(Boolean)});
    if(getView()!=='diary'){
     leaveView();
     setView('diary');
     selectTab('diary-tab');
    }
    const sameDate=payload.date===getDate();
    if(!sameDate&&payload.date)setDate(payload.date);
    let current=getDiary();
    if(current&&sameDate&&optimisticRows?.length){
     current=applyOptimisticPhotoEntries(current,{payload,rows:optimisticRows,requestId:queued.requestId});
     setDiary(current);
    }
    if(current){
     const projected=await localDiaryView(getDate(),current);
     if(projected)setDiary(projected);
     render();
    }
   },
   onChange:load,
  });
 }

 function recordEditor(kind,record,initialGroup){
  return mountRecordEditor({kind,record,initialGroup,date:getDate(),show,close,header,content,onChange:load});
 }

 function barcode(mode='camera'){
  const diary=getDiary();
  if(!diary)return;
  openBarcode({
   mode,show,close,
   onMissing:()=>search(),
   header,content,
   date:getDate,
   groups:diary.groups,
   group,
   onChange:load,
   revision:()=>getDiary().revision,
  });
 }

 function textLog(initialGroup){
  const diary=getDiary();
  if(!diary)return;
  const log=mountTextLog({
   show,close,header,content,
   date:getDate,
   groups:diary.groups,
   initialGroup,
   onChange:load,
  });
  setCleanup(Object.assign(log.dispose,{back:log.back}));
 }

 function openDiaryNutrient(nutrient){
  return openNutrientDetail({
   nutrient,
   date:getDate(),
   entryIds:null,
   show,header,content,
   onSource:source=>{
    const entry=getDiary().entries.find(row=>row.id===source.id);
    if(entry)edit({entry});
   },
  });
 }

 function disposeViewTransient(){
  groupAddMenu?.close(false);groupAddMenu=null;
  diaryFastingAction?.dispose();diaryFastingAction=null;
  waterMenu?.close(false);waterMenu=null;
  waterAmount?.close();waterAmount=null;
 }

 function disposeAll(){
  addMenu?.dispose();addMenu=null;
  disposeViewTransient();
 }

 return {
  runAddAction,
  handleGroupQuickAdd,
  openAddMenu,
  openInsights,
  mealAction,
  summaryAction,
  search,
  edit,
  photoLog,
  recordEditor,
  barcode,
  textLog,
  openDiaryNutrient,
  disposeViewTransient,
  disposeAll,
 };
}
