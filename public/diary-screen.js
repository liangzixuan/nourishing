import {diaryGroups,defaultDiaryGroup,walkingEfforts,priorWalkingEfforts} from './local-diary-projection.js';
import {uiLanguage,t} from './app-language.js';
import {coreText} from './core-cloud-messages.js';
import {diaryEntryAmount,diaryGroupSubtotal} from './diary-table-presentation.js';
import {diarySummaryMarkup,mountDiarySummary} from './diary-summary.js';
import {diaryCycleMarkup} from './diary-cycle.js';
import {notePhotoThumbnail} from './note-photos.js';
import {bindDiaryRowSwipe} from './diary-row-swipe.js';
import {biometricCatalogDefinition} from './offline-source/server/biometric-library.mjs';
import {biometricCatalogLabel} from './record-source/biometric-catalog-language.js';
import {mobileDiaryHeader,mobileDiaryGroups,mobileDiaryRecord,diarySymbol,diaryFoodIcon} from './diary-view.js';
import {escape as e} from './html.js';
import {waterRecordAmount} from './water.js';
import {waterText} from './water-messages.js';

export const formatDate=d=>
 `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;

export const today=()=>formatDate(new Date());

export const num=(v,d=1)=>(Number.isFinite(v)?v.toLocaleString(uiLanguage(),{maximumFractionDigits:d}):'—');

export function normalizeDiaryResult(result){
 if(result.groups.includes(defaultDiaryGroup))return result;
 const groups=diaryGroups(result.groups);
 const rows=result.recordDisplay.groups;
 const recordDisplay=rows.some(row=>row.name===defaultDiaryGroup)
  ?result.recordDisplay
  :{...result.recordDisplay,groups:[...rows,{name:defaultDiaryGroup,configured:true,records:[]}]};
 return {...result,groups,recordDisplay};
}

function diaryTimestamp(time){
 if(!time)return '';
 const display=new Date(`2000-01-01T${time}Z`).toLocaleTimeString(uiLanguage(),{hour:'numeric',minute:'2-digit',timeZone:'UTC'});
 return `<span class="md-record-time" aria-hidden="true"></span>${e(display.toLocaleLowerCase(uiLanguage()))}`;
}

export function formatEntryMeta(row,time,walkingEffort){
 let detail;
 if(walkingEffort){
  const duration=row.duration.toLocaleString(uiLanguage(),{minimumFractionDigits:1,maximumFractionDigits:2});
  detail=`${duration} min - ${t('exerciseBrowser.'+walkingEffort)}`;
 }else if(row.kind==='exercise'){
  detail=`${num(row.duration)} min`;
 }else if(row.mealId&&row.amount===1){
  detail=coreText('diary.singleMeal');
 }else if(row.quantity!==undefined){
  const unitLabel=row.unit==='portion'?row.facts?.portionLabel??coreText('diary.portions'):row.unit;
  detail=`${num(row.quantity)} ${unitLabel}`;
 }else{
  detail=coreText(row.amount===1?'diary.serving':'diary.servings',{amount:num(row.amount)});
 }
 if(row.kind==='exercise')return e([time,detail].filter(Boolean).join(' · '));
 return [diaryTimestamp(time),e(detail)].filter(Boolean).join(' - ');
}

const heartRateDefinition=biometricCatalogDefinition('heart-rate');

export function renderDiaryRow({diary,diaryTools,collection,row}){
 const swipeOptions={swipe:!diaryTools.selection(),canDelete:!diary.completed,labels:{actions:coreText('diary.actions'),remove:t('mobileRepeat.delete')}};
 const time=diary.presentation?.settings?.showTimestamp===false?'':row.time;
 if(collection==='entries'){
  const icon=row.kind==='exercise'
   ?'<span class="md-exercise-icon" aria-hidden="true"></span>'
   :diaryFoodIcon(row.mealId?'meal':row.recipeId?'recipe':'food');
  // Older catalog records do not identify whether the user chose a preset or a specific pace.
  const selection=row.exerciseSelection;
  const walkingEffort=row.kind==='exercise'&&selection?.generalWalking&&row.name===selection.description&&(walkingEfforts[selection.code]??priorWalkingEfforts[selection.code]);
  return mobileDiaryRecord({
   ...swipeOptions,
   id:row.id,
   collection,
   name:walkingEffort?t('exerciseBrowser.generalWalking'):row.facts?.name??row.name,
   meta:formatEntryMeta(row,time,walkingEffort),
   amount:diaryEntryAmount(row,diary.summary.diaryTable,{energyUnit:diary.energyUnit,language:uiLanguage(),exerciseFractionDigits:walkingEffort?1:2}),
   icon,
   selectBox:diaryTools.selectBox(collection,row),
   action:'edit-entry',
  });
 }
 const isNote=collection==='notes';
 const waterAmount=isNote?null:waterRecordAmount(diary,row);
 const heartRate=!isNote&&row.type===heartRateDefinition.type;
 const metricName=heartRate?biometricCatalogLabel({selection:{kind:'catalog',id:heartRateDefinition.id},label:heartRateDefinition.label},uiLanguage()):row.type;
 const timestamp=diaryTimestamp(time);
 const thumb=isNote?notePhotoThumbnail(row):'';
 return mobileDiaryRecord({
  ...swipeOptions,
  id:row.id,
  collection,
  name:isNote?row.text:waterAmount?waterText('water'):metricName,
  meta:waterAmount?[timestamp,e(waterAmount)].filter(Boolean).join(' - '):timestamp,
  amount:isNote
   ?''
   :waterAmount
    ?`<span class="water-row-energy">${(0).toLocaleString(uiLanguage(),{minimumFractionDigits:1})}<small>${e(diary.energyUnit??'kcal')}</small></span>`
    :`<span class="md-biometric-amount">${num(row.value,20)}<small>${e(row.unit)}</small></span>`,
  icon:waterAmount
   ?'<img class="water-row-icon" src="/record-source/biometric-icons/water.svg" alt="">'
   :heartRate
    ?'<span class="md-heart-rate-icon" aria-hidden="true"></span>'
    :isNote
     ?'<svg class="md-note-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M4 2h10l6 6v13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1Zm9 2v5h5Zm-7 9v2h11v-2Zm0 4v2h9v-2Z"/></svg>'
     :diarySymbol('monitor_heart'),
  selectBox:diaryTools.selectBox(collection,row),
  action:isNote?'edit-note':'edit-biometric',
  extra:thumb
   ?`<button type="button" class="icon-button" data-action="edit-note" aria-label="${e(coreText('diary.notePhoto'))}">${thumb}</button>`
   :'',
 });
}

export function renderDiaryPage({page,dateBar,diary,date,account,selectedDiaryGroup,icons,diaryTools,selectTab,onSummaryAction,onGroupSelect}){
 selectTab('diary-tab');
 dateBar.dataset.date=date;
 dateBar.hidden=false;
 document.querySelector('#diary-tab').setAttribute('aria-current','page');
 document.querySelector('#foods-tab').removeAttribute('aria-current');

 dateBar.innerHTML=diaryTools.selectionHeader(icons)||mobileDiaryHeader({
  date,
  today:today(),
  complete:diary.completed,
  icons,
  menu:`<button type="button" data-diary-menu class="icon-button" aria-label="${e(coreText('diary.actions'))}">${icons.more}</button>`,
  labels:{
   today:t('discover.range.today'),
   complete:coreText('diary.complete'),
   reopen:t('diary.reopen'),
   previous:t('diary.previous'),
   next:t('diary.next'),
   date:t('diary.date'),
  },
  language:uiLanguage(),
 });

 const display=diary.recordDisplay;
 const maps=Object.fromEntries(['entries','notes','biometrics'].map(col=>[col,new Map(diary[col].map(row=>[row.id,row]))]));
 const records=display.groups
  .flatMap(g=>g.records.map(ref=>({...ref,group:g.name,row:maps[ref.collection].get(ref.id)})))
  .filter(item=>item.row);
 const groupMarkup=mobileDiaryGroups({
  selectedGroup:diary.groups.includes(selectedDiaryGroup)?selectedDiaryGroup:null,
  groups:display.groups.map(g=>g.name),
  configuredGroups:diary.groups,
  records,
  renderRow:({collection,row})=>renderDiaryRow({diary,diaryTools,collection,row}),
  showGroups:display.showGroups,
  selectBox:g=>diaryTools.groupBox(g),
  subtotal:g=>diaryGroupSubtotal(diary.summary.diaryTable,g,{energyUnit:diary.energyUnit,language:uiLanguage()}),
  groupAction:g=>`<button type="button" class="md-swipe-options diary-group-tools" data-md-swipe-action data-tool-group="${e(g)}" aria-label="${e(coreText('diary.groupActions',{group:g}))}"><img src="/snapshot-source/dots-vertical.svg" alt=""></button>`,
  icons,
  labels:{add:t('diary.addFood'),toggle:coreText('diary.toggleGroup')},
 });

 const focusedGroup=page.contains(document.activeElement)?document.activeElement.dataset.toolGroup:undefined;
 page.innerHTML=`${diaryCycleMarkup(diary.cycleDays)}${diarySummaryMarkup(diary,diaryTools.selection(),account?.id)}<div class="md-diary diary-layout">${groupMarkup}</div>`;
 if(focusedGroup!==undefined)page.querySelector(`[data-tool-group="${CSS.escape(focusedGroup)}"]`)?.focus({preventScroll:true});
 const disposeRowSwipe=bindDiaryRowSwipe(page);
 const summaryPanel=mountDiarySummary({
  root:page,
  diary,
  onAction:onSummaryAction,
  onGroupSelect,
  selection:diaryTools.selection(),
 });
 return {summaryPanel,disposeRowSwipe};
}

export function updateRecordDisplay(recordDisplay,{add=[],removeIds=new Set(),move=null}={}){
 if(!recordDisplay?.groups)return recordDisplay;
 const groups=recordDisplay.groups.map(g=>({
  ...g,
  records:g.records.filter(ref=>!(ref.collection==='entries'&&(removeIds.has(ref.id)||(move&&ref.id===move.id)))),
 }));
 const appendTo=(groupName,id)=>{
  let target=groups.find(g=>g.name===(groupName||defaultDiaryGroup));
  if(!target){
   target={name:groupName||'Uncategorized',records:[]};
   groups.push(target);
  }
  target.records.push({collection:'entries',id});
 };
 if(move)appendTo(move.group,move.id);
 for(const row of add)appendTo(row.group,row.id);
 return {...recordDisplay,groups};
}

export function applyOptimisticEntry(diary,date,{type,value,item,requestId}){
 if(type==='entry.delete'){
  return {
   ...diary,
   entries:diary.entries.filter(row=>row.id!==value.id),
   recordDisplay:updateRecordDisplay(diary.recordDisplay,{removeIds:new Set([value.id])}),
  };
 }
 if(type==='entry.update'){
  const sameDay=value.date===date;
  return {
   ...diary,
   entries:sameDay
    ?diary.entries.map(row=>(row.id===value.id?{...row,...value}:row))
    :diary.entries.filter(row=>row.id!==value.id),
   recordDisplay:sameDay
    ?updateRecordDisplay(diary.recordDisplay,{move:{id:value.id,group:value.group}})
    :updateRecordDisplay(diary.recordDisplay,{removeIds:new Set([value.id])}),
  };
 }
 if(type==='entry.add'&&value.date===date){
  const added={
   id:requestId,
   ...value,
   name:item?.resource?.name??'',
   facts:item?.facts??{name:item?.resource?.name??''},
  };
  return {
   ...diary,
   entries:[...diary.entries,added],
   recordDisplay:updateRecordDisplay(diary.recordDisplay,{add:[added]}),
  };
 }
 return diary;
}

export function applyOptimisticPhotoEntries(diary,{payload,rows,requestId}){
 const added=rows.map((row,idx)=>({
  id:requestId+'-'+idx,
  date:payload.date,
  time:payload.time,
  group:payload.group,
  foodId:row.foodId,
  name:row.name,
  ...(row.quantity!==undefined?{quantity:row.quantity,unit:row.unit}:{amount:row.amount??1}),
  facts:{
   name:row.name,
   portionLabel:row.portionLabel,
   calories:row.preview?.nutrition?.totals?.calories??null,
   protein:row.preview?.nutrition?.totals?.protein??null,
   carbs:row.preview?.nutrition?.totals?.carbs??null,
   fat:row.preview?.nutrition?.totals?.fat??null,
  },
 }));
 return {
  ...diary,
  entries:[...diary.entries,...added],
  recordDisplay:updateRecordDisplay(diary.recordDisplay,{add:added}),
 };
}
