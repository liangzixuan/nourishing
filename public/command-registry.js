// Declarative client command registry: local state projection, saved-definition
// response projection, and transactional outbox prepare/acknowledge hooks.
import {
 updateFavoriteList,
 applyFastingChange,
 prepareDiaryRecordUpdate,
 storeChartDefinition,
 applyTargetPolicyToState,
 applyMealSuggestionPreferenceLocal,
 changeCoachPreferences,
 removeLibraryItem,
 applyProfileSettingsProjection,
 projectDiaryBulkWrite,
 copiedDiaryRecords,
 prepareDiaryDisplayCommand,
 checkLocalReviewSave,
 projectLocalDiary,
 usesNutrientTargets,
} from './local-diary-projection.js';
import {diaryGroupSlots,editDiaryGroupSlot,renameDiaryGroup} from './local-group-rename.js';
import {mergeEntryUpdate} from './report-source/server/entry-update-fields.mjs';
import {expandedDiarySources} from './report-source/server/resource-expansion.mjs';
import {projectFastingResponse} from './fasting-source/device.js';
import {offlineFailure} from './offline-errors.js';
import {
 signedReviewKind,
 isSavedDefinitionCommand,
 usesNutrientTargetAck,
 isSnapshotCommand,
} from './command-metadata.js';

export * from './command-metadata.js';

function createStateMutators(state){
 const replace=(collection,value)=>{
  state[collection]??=[];
  const i=state[collection].findIndex(item=>item.id===value.id);
  if(i<0)state[collection].push(value);else state[collection][i]=value;
 };
 const remove=(collection,id)=>{state[collection]=(state[collection]??[]).filter(item=>item.id!==id);};
 return {replace,remove};
}

const applyLibraryDelete=({state,type,p})=>removeLibraryItem(state,type.split('.')[0],p.id);

const applySelectionReusable=({row,p,result,replace})=>{
 if(result?.records)return;
 const draft=row.projection?.reusable;
 if(!draft)return;
 const foods=new Map((draft.foods??[]).map((food,index)=>[food.id,{...structuredClone(food),id:`${row.command.operationId}-food-${index}`}]));
 for(const food of foods.values())replace('foods',food);
 const resource=structuredClone(draft.resource),field=draft.kind==='recipe'?'ingredients':'items';
 resource[field]=resource[field].map(item=>foods.has(item.foodId)?{...item,foodId:foods.get(item.foodId).id}:item);
 replace(draft.kind+'s',{...resource,id:row.command.operationId,name:p.draft?.name??p.name});
};

const applyProjectedEntries=({row,result,replace})=>{
 if(!result?.records?.entries&&row.projection?.entries){
  row.projection.entries.forEach((item,index)=>replace('entries',{...item,id:`${row.command.operationId}-${index}`,_pending:!result}));
 }
};

const applyPhotoOrMealLog=({row,p,result,replace})=>{
 const rows=row.projection?.entries??p.rows??[];
 if(p.destination&&p.destination.kind!=='diary')return;
 rows.forEach((item,index)=>replace('entries',{...item,id:result?.records?.entries?.[index]?.id??result?.entryIds?.[index]??`${row.command.operationId}-${index}`,date:p.date,time:p.time,group:p.group,_pending:!result}));
};

// Domain-grouped command state handlers. Handlers in PRE_FOOD_HANDLERS run before
// generic projection.foods insertion; POST_FOOD_HANDLERS run after.
const PRE_FOOD_HANDLERS=Object.freeze({
 'food.delete':applyLibraryDelete,
 'recipe.delete':applyLibraryDelete,
 'meal.delete':applyLibraryDelete,
 'barcode.log':({state,row,result,replace})=>{
  if(result?.records)return;
  const food=row.projection.barcodeFood;
  if(!state.foods.some(item=>item.id===food.id))replace('foods',{...food,_pending:!result});
  if(row.projection.barcodeEntry)replace('entries',{...row.projection.barcodeEntry,id:result?.entryIds?.[0]??row.command.operationId,_pending:!result});
 },
 'selection.recipe':applySelectionReusable,
 'selection.meal':applySelectionReusable,
 'records.copy':({state,row,p,result,replace})=>{
  if(result?.records)return;
  const selection=p.selection;
  const records=selection.scope==='selected'
   ?selection.records.map(ref=>({collection:ref.collection,row:state[ref.collection]?.find(item=>item.id===ref.id&&item.date===selection.date)})).filter(item=>item.row)
   :['entries','biometrics','notes'].flatMap(collection=>(state[collection]??[]).filter(item=>item.date===selection.date&&(selection.scope==='day'||item.group===selection.group)).map(row=>({collection,row})));
  for(const {collection,record}of copiedDiaryRecords(records,p.destination,(collection,index)=>`${row.command.operationId}-${collection}-${index}`)){
   replace(collection,{...record,_pending:!result});
  }
 },
});

const POST_FOOD_HANDLERS=Object.freeze({
 // Library & favorites
 'favorite.set':({state,p})=>{state.settings.favorites=updateFavoriteList(state.settings.favorites??[],{kind:p.kind,id:p.id},p.enabled);},
 'food.copy':({row,result,replace})=>{
  if(!result?.records?.foods&&row.projection?.foods?.[0]){
   replace('foods',{...structuredClone(row.projection.foods[0]),id:result?.item?.id??row.command.operationId,_pending:!result});
  }
 },
 'food.multi.add':({row,result,replace})=>{
  if(result?.records)return;
  for(const [index,entry]of (row.projection.entries??[]).entries())replace('entries',{...entry,id:row.command.operationId+'-'+index,_pending:true});
  for(const recipe of row.projection.recipes??[])replace('recipes',{...recipe,id:row.command.operationId,_pending:true});
 },

 // Coach & insights
 'coach.preferences':({state,p})=>{
  try{changeCoachPreferences(state,p);state.settings.coachStarted=true;}
  catch{if(p?.preferences){state.settings.coachPreferences=structuredClone(p.preferences);state.settings.coachStarted=true;}}
 },
 'foodSuggestion.preference':({state,p})=>{
  try{applyMealSuggestionPreferenceLocal(state,p);}catch{/* Server validation remains authoritative. */}
 },

 // Diary entries, notes, biometrics, water, exercise
 'text.log':applyProjectedEntries,
 'repeat.apply':applyProjectedEntries,
 'entry.add':({state,row,p,id,result,replace})=>{
  if(result?.records?.entries)return;
  if(p.mealId&&state.settings.alwaysExpandMeals===true){
   for(const [index,child]of expandedDiarySources(state,{...p,id:row.command.operationId}).entries()){
    replace('entries',{...child,id:`${row.command.operationId}-${index}`,_pending:!result});
   }
  }else replace('entries',{...p,id,_pending:!result});
 },
 'entry.update':({state,p,result,replace})=>{
  const old=state.entries?.find(item=>item.id===p.id);
  if(old)replace('entries',{...mergeEntryUpdate(old,p),_pending:!result});
 },
 'entry.delete':({p,remove})=>remove('entries',p.id),
 'entry.expand':({state,row,p,result})=>{
  const position=state.entries.findIndex(entry=>entry.id===p.id);
  if(position!==-1){
   const children=result?.records?.entries??row.projection.entries.map((item,index)=>({...item,id:`${row.command.operationId}-${index}`,_pending:true}));
   state.entries.splice(position,1,...children);
  }
 },
 'entry.ingredients.adjust':({state,p})=>{
  const entry=state.entries.find(row=>row.id===p.id);
  if(!entry)return;
  if(p.kind==='meal'){entry.mealItems=structuredClone(p.items);entry.amount=1;delete entry.quantity;delete entry.unit;delete entry.portionId;}
  else entry.recipeOverride={version:1,ingredients:structuredClone(p.items),...structuredClone(p.basis)};
 },
 'note.add':({p,id,result,replace})=>replace('notes',{...p,id,_pending:!result}),
 'note.delete':({p,remove})=>remove('notes',p.id),
 'note.photo.save':({state,row,p,id,result,replace})=>{
  const noteId=p.id??id,existing=state.notes?.find(item=>item.id===noteId);
  const note={...row.projection?.notes?.[0],...existing,...p.fields,id:noteId,_pending:!result};
  const photo=row.transport.body.photo;
  if(photo.mode!=='keep'){
   delete note.imageId;delete note.localPhoto;
   if(photo.mode==='replace'){
    if(photo.id)note.imageId=photo.id;
    if(!result)note.localPhoto=row.projection?.noteSource??photo.dataUrl;
   }
  }
  replace('notes',note);
 },
 'biometric.delete':({p,remove})=>remove('biometrics',p.id),
 'water.add':({p,id,result,replace})=>replace('biometrics',{id,date:p.date,time:p.time,...(Object.hasOwn(p,'group')?{group:p.group}:{}),type:'Water',unit:'mL',value:p.amount,_pending:!result}),
 'exercise.add':({p,id,result,replace})=>replace('entries',{date:p.date,time:p.time,group:p.group,name:p.name,duration:p.duration,caloriesBurned:p.calories,kind:'exercise',id,_pending:!result}),
 'exercise.catalog.add':({row,id,result,replace})=>{
  if(!result&&row.projection?.entries?.[0])replace('entries',{...row.projection.entries[0],id,_pending:true});
 },
 'record.correct':({state,row,p,result,replace})=>{
  if(result?.records?.[p.collection])return;
  const old=state[p.collection]?.find(item=>item.id===p.id);
  if(old)replace(p.collection,{...prepareDiaryRecordUpdate(state,p,row.projection?.exerciseActivity).after,_pending:!result});
 },
 'photo.log':applyPhotoOrMealLog,
 'meal.log':applyPhotoOrMealLog,
 'day.complete':({state,p})=>{
  state.settings.completedDays=(state.settings.completedDays??[]).filter(day=>day!==p.date);
  if(p.completed)state.settings.completedDays.push(p.date);
 },

 // Display, dashboard, health, groups & charts
 'pauseLife.save':({state,p})=>{state.settings.pauseLife=structuredClone(p.policy);},
 'dashboard.widgets':({state,p})=>{
  const base=state.settings.dashboard??{widgets:{},weightMetric:null};
  state.settings.dashboard={widgets:{energy:true,weight:true,fasting:true,nutrition:true,coach:true,streaks:true,sleep:true,glucose:false,cycle:false,...base.widgets,...p.patch},weightMetric:base.weightMetric??null};
 },
 'dashboard.preferences':({state,p})=>{state.settings.discover={...state.settings.discover,version:1,...p.patch};},
 'addMenu.save':({state,p})=>{state.settings.addMenu=structuredClone(p.addMenu);},
 'cycle.display':({state,p})=>{state.settings.cycleDisplay=structuredClone(p.policy);},
 'glucose.settings':({state,p})=>{state.settings.glucoseTimeline=structuredClone(p.policy);},
 'display.save':({state,p})=>{Object.assign(state.settings,p);},
 'preferences.patch':({state,p})=>{Object.assign(state.settings,p);},
 'group.editSlot':({state,p})=>{if(state.settings.groups&&diaryGroupSlots(state.settings)[p.slot-1]===p.from)editDiaryGroupSlot(state,p);},
 'group.rename':({state,p})=>{if(state.settings.groups?.includes(p.from))renameDiaryGroup(state,p);},
 'chart.delete':({state,p,remove})=>{remove('charts',p.id);if(state.settings.mobileCharts?.custom)delete state.settings.mobileCharts.custom[p.id];},
 'chart.save':({state,p,result})=>{if(Array.isArray(state.charts))storeChartDefinition(state,structuredClone(result?.records?.charts?.[0]??p));},

 // Snapshots & repeats
 'snapshot.delete':({p,remove})=>remove('progressSnapshots',p.id),
 'snapshot.update':({state,p,replace})=>{const old=state.progressSnapshots?.find(row=>row.id===p.id);if(old)replace('progressSnapshots',{...old,...p});},
 'snapshot.add':({row,id,replace})=>{for(const item of row.projection?.snapshots??[])replace('progressSnapshots',{...item,id});},
 'repeat.delete':({p,remove})=>remove('repeats',p.id),
 'repeat.setEnabled':({state,p})=>{const item=state.repeats?.find(row=>row.id===p.id);if(item)item.enabled=p.enabled;},
 'repeat.save':({p,id,replace})=>replace('repeats',{...p,id:p.id??id}),
});

export function applyWriteToState(state,row,result){
 const {type,payload:p}=row.command;
 const id=result?.records?.entries?.[0]?.id??result?.records?.biometrics?.[0]?.id??result?.records?.notes?.[0]?.id??result?.item?.id??result?.id??row.command.operationId;
 const {replace,remove}=createStateMutators(state);
 const ctx={state,row,type,p,id,result,replace,remove};

 const fastingChange=result?.fastingChange??row.projection?.fastingChange;
 if(fastingChange)applyFastingChange(state,fastingChange);
 projectDiaryBulkWrite(state,row.command);

 if(Object.hasOwn(PRE_FOOD_HANDLERS,type))PRE_FOOD_HANDLERS[type](ctx);
 if(row.projection?.library&&!result?.records){
  const {kind,resource,mode,previousId}=row.projection.library;
  if(mode==='preserve'){const previous=state[kind+'s']?.find(item=>item.id===previousId);if(previous)previous.retired=true;}
  replace(kind+'s',{...structuredClone(resource),id:mode==='update'?resource.id:id,_pending:!result});
 }
 for(const food of row.projection?.foods??[])if(!(state.foods??[]).some(item=>item.id===food.id))replace('foods',structuredClone(food));

 if(row.projection?.diarySettings)Object.assign(state.settings,row.projection.diarySettings);
 if(row.projection?.chartState&&type!=='chart.save'){
  state.settings.mobileCharts=structuredClone(row.projection.chartState.mobileCharts);
  state.charts=structuredClone(row.projection.chartState.charts);
 }
 if(type.startsWith('profileSettings.')){
  const record=applyProfileSettingsProjection(state,row.command,id);
  if(record)record._pending=!result;
 }else if(type.startsWith('targetPolicy.')){
  try{applyTargetPolicyToState(state,row.command,{today:row.projection?.today??new Date().toLocaleDateString('en-CA')});}
  catch{/* Server validation remains authoritative. */}
 }else if(Object.hasOwn(POST_FOOD_HANDLERS,type)){
  POST_FOOD_HANDLERS[type](ctx);
 }
 if(result?.records){
  for(const [collection,rows]of Object.entries(result.records))for(const record of rows)replace(collection,record);
 }
}

function withRecord(rows,item){
 return rows.some(row=>row.id===item.id)?rows.map(row=>row.id===item.id?item:row):[...rows,item];
}

const SAVED_DEFINITION_PROJECTORS=Object.freeze({
 'favorite.set':(path,view,row)=>{
  if(path!=='/api/library/favorites'||!view?.items)return view;
  const {payload}=row.command,ref={kind:payload.kind,id:payload.id},item=row.projection.favoriteItem;
  return !payload.enabled||item?{...view,items:updateFavoriteList(view.items,item??ref,payload.enabled)}:view;
 },
 'fasting.schedule.save':(path,view,row,receipt)=>{
  if(row.projection?.fastingChange||!/^\/api\/fasting(?:\?|$)/.test(path)||!view?.schedules)return view;
  const {payload}=row.command;
  const schedule=receipt?.fastingSchedule??{...payload,timeZone:row.projection.scheduleZone,revision:payload.revision+1,nextStart:null,_pending:true};
  return {...view,schedules:withRecord(view.schedules,schedule)};
 },
 'dashboard.widgets':(path,view,row)=>{
  if(!/^\/api\/dashboard(?:\?|$)/.test(path)||!view?.dashboard?.widgets)return view;
  const next=structuredClone(view);
  Object.assign(next.dashboard.widgets,row.command.payload.patch);
  if(next.capture?.settings?.widgets)Object.assign(next.capture.settings.widgets,row.command.payload.patch);
  return next;
 },
 'dashboard.preferences':(path,view,row)=>{
  if(!/^\/api\/dashboard(?:\?|$)/.test(path)||!view?.dashboard?.widgets)return view;
  const next=structuredClone(view),patch=row.command.payload.patch;
  Object.assign(next.preferences,patch);
  if(patch?.reportWidget&&next.summaries?.[patch.reportWidget])next.summary=structuredClone(next.summaries[patch.reportWidget]);
  return next;
 },
 'dashboard.streakReset':(path,view,row)=>{
  if(!/^\/api\/dashboard(?:\?|$)/.test(path)||!view?.dashboard?.widgets)return view;
  const next=structuredClone(view),count=row.command.payload.count;
  if(next.streaks)next.streaks={...next.streaks,current:count};
  if(next.capture?.cards?.streaks)next.capture.cards.streaks={...next.capture.cards.streaks,current:count};
  return next;
 },
 'chart.delete':(path,view,row,receipt)=>{
  if(/^\/api\/dashboard(?:\?|$)/.test(path)&&view?.pinnedCharts){
   return {...view,pinnedCharts:projectSavedDefinition('/api/charts',view.pinnedCharts,row,receipt)};
  }
  if(!/^\/api\/charts(?:\?|$)/.test(path)||!view?.saved)return view;
  const {payload}=row.command,id='custom:'+payload.id;
  return {...view,saved:view.saved.filter(chart=>chart.id!==payload.id),catalog:view.catalog.filter(card=>card.id!==id),cards:view.cards.filter(card=>card.id!==id)};
 },
 'chart.save':(path,view,row,receipt)=>{
  if(!/^\/api\/charts(?:\?|$)/.test(path)||!view?.saved||!row.projection?.chartDate)return view;
  const chart=receipt?.records?.charts?.[0]??row.command.payload,id='custom:'+chart.id;
  const cached=row.projection?.chartCard;
  const card=cached&&row.projection.chartDate===view.to&&(!cached.cycleOverlayEnabled||cached.cycleOverlay.calendar.asOf===view.calendar.asOf)?{...cached,name:chart.name,definition:chart}:null;
  const selected=new URL(path,'http://localhost').searchParams.get('card');
  const previous=view.catalog.find(item=>item.id===id);
  const descriptor={...previous,id,kind:'custom',chartId:chart.id,name:chart.name,settings:{...(card?.settings??previous?.settings),visible:chart.visible}};
  const cards=card&&(selected===id||!selected&&chart.visible)?withRecord(view.cards,card):view.cards.filter(item=>item.id!==id);
  return {...view,saved:withRecord(view.saved,card?chart:{...chart,_awaitingPlot:true}),cards,catalog:withRecord(view.catalog,descriptor)};
 },
});

// Apply one saved definition to every cached view that contains its collection.
export function projectSavedDefinition(path,view,row,receipt){
 const type=row.command.type;
 return Object.hasOwn(SAVED_DEFINITION_PROJECTORS,type)?SAVED_DEFINITION_PROJECTORS[type](path,view,row,receipt):view;
}

// Synchronous outbox lifecycle hooks used by offline-store.js inside IDB transactions.
export function prepareBackgroundWrite({next,path,body,projection,ownerId,createdAt,effectiveState}){
 if(body.type==='scoreDisplay.change'||body.type==='diaryDisplay.save'){
  if(!next.snapshot?.state)throw offlineFailure('copyChanged');
  projection.diarySettings=prepareDiaryDisplayCommand(effectiveState(),body).payload;
 }
 const reviewKind=signedReviewKind(path);
 if(reviewKind==='photo.log')checkLocalReviewSave('photo.log',body,ownerId,createdAt.getTime());
 else if(reviewKind==='barcode.log')checkLocalReviewSave('barcode.log',body.payload,ownerId,createdAt.getTime());
}

export function enqueueBackgroundWrite({next,body,projection,row}){
 // A photo deleted before its first send has no server record to remove.
 // Once attempted, keep both writes so an uncertain receipt resolves first.
 const draft=body.type==='snapshot.delete'&&next.pending.find(item=>item.command.type==='snapshot.add'&&item.command.operationId===body.payload.id&&!item.attempted);
 if(draft){
  next.pending=next.pending.filter(item=>item!==draft&&!(item.command.type==='snapshot.update'&&item.command.payload.id===body.payload.id));
 }else{
  next.pending.push(row);
 }
 if(body.type==='entry.ingredients.adjust'&&projection.hideMealAdjustmentNotice)next.hideMealAdjustmentNotice=true;
 if(projection.fastingContext)next.fastingContext=projection.fastingContext;
}

export function applyAcknowledgedCacheUpdates({copy,row,result,responses,acknowledgeSnapshot}){
 if(isSnapshotCommand(row.command.type)){
  const path='/api/snapshots',cached=responses.get(path);
  cached.onsuccess=()=>{
   const base=cached.result?.value??{items:copy.snapshot?.state?.progressSnapshots??[]};
   responses.put({path,value:acknowledgeSnapshot(base,row,result),savedAt:0});
  };
 }
 // Keep already-open diary screens current while the canonical refresh runs.
 const definition=isSavedDefinitionCommand(row.command.type);
 const nutrientTarget=usesNutrientTargetAck(row.command.type);
 if(copy.snapshot?.state||definition||result.fastingChange){
  const read=responses.getAll();
  read.onsuccess=()=>{
   for(const cached of read.result){
    if(copy.snapshot?.state&&nutrientTarget&&usesNutrientTargets(cached.path)){
     responses.put({...cached,nutrientTargetRevision:result.revision,savedAt:0});
    }
    if(result.fastingChange){
     const value=projectFastingResponse(cached.path,cached.value,copy.snapshot?.state,[result.fastingChange],result.revision);
     if(value!==cached.value)responses.put({...cached,value:{...value,revision:result.revision},savedAt:0});
    }
    if(definition){
     const value=projectSavedDefinition(cached.path,cached.value,row,result);
     if(value!==cached.value)responses.put({...cached,value:{...value,revision:result.revision},savedAt:0});
    }
    if(copy.snapshot?.state&&/^\/api\/diary(?:\?|$)/.test(cached.path)&&cached.value?.date){
     try{responses.put({...cached,value:projectLocalDiary(copy.snapshot.state,cached.value.date,{...cached.value,revision:result.revision}),savedAt:0});}
     catch{/* A missing local resource is refreshed from the server. */}
    }
   }
  };
 }
}
