// Pure declarative command metadata: endpoint routing, cache invalidation,
// transport classification, and receipt identity extraction (zero DOM/IDB deps).

export const DIARY_PREFIXES=['/api/diary','/api/dashboard','/api/charts','/api/nutrition-report','/api/food-insights/'];
export const DISPLAY_PREFIXES=['/api/display','/api/pause-life','/api/diary','/api/dashboard','/api/charts'];
export const TARGET_PREFIXES=['/api/profile-settings','/api/targets','/api/target-policies','/api/nutrient-targets','/api/diary','/api/dashboard','/api/nutrition-report','/api/food-insights/'];
export const LIBRARY_PREFIXES=['/api/library','/api/food-search','/api/food-insights/','/api/diary','/api/dashboard'];
export const FASTING_PREFIXES=['/api/fasting','/api/diary','/api/dashboard'];
export const REMINDER_PREFIXES=['/api/reminders'];
export const REPEAT_PREFIXES=['/api/repeats','/api/diary'];
export const SNAPSHOT_PREFIXES=['/api/snapshots','/api/diary','/api/dashboard'];

const COMMAND_ENDPOINTS=Object.freeze({
 'cycle.import':'/api/cycle/import',
 'cycle.remove':'/api/cycle/remove',
 'share.import':'/api/library/share/import',
 'records.copy':'/api/diary/tools/save',
 'records.clear-amounts':'/api/diary/tools/save',
 'records.move-group':'/api/diary/tools/save',
 'records.set-time':'/api/diary/tools/save',
 'records.delete':'/api/diary/tools/save',
 'selection.meal':'/api/diary/tools/save',
 'selection.recipe':'/api/diary/tools/save',
 'diary.sort-all':'/api/diary/tools/save',
 'diary.order':'/api/diary/tools/save',
 'group.order':'/api/diary/tools/save',
 'barcode.log':'/api/barcode/save',
 'library.retirement':'/api/library/command',
 'entry.ingredients.adjust':'/api/diary/ingredients/save',
});

export function commandEndpoint(type){
 return Object.hasOwn(COMMAND_ENDPOINTS,type)?COMMAND_ENDPOINTS[type]:'/api/workspace/command';
}

const EXACT_COMMAND_INVALIDATIONS=Object.freeze({
 'addMenu.save':['/api/diary','/api/display'],
 'cycle.display':['/api/cycle','/api/diary','/api/dashboard'],
 'glucose.settings':['/api/glucose-timeline','/api/dashboard'],
});

const PREFIX_COMMAND_INVALIDATIONS=[
 [/^(?:entry|note|biometric|water|day|records|photo|barcode|text|meal)\./,DIARY_PREFIXES],
 [/^(?:display|pauseLife|scoreDisplay|diaryDisplay|diary|group)\./,DISPLAY_PREFIXES],
 [/^dashboard\./,['/api/dashboard','/api/display']],
 [/^(?:profile|profileSettings|target|targets|targetPolicy|nutrient-target|nutrientTarget|energy|weight-goal|macro)\./,TARGET_PREFIXES],
 [/^coach\./,['/api/coach/preferences']],
 [/^foodSuggestion\./,['/api/food-insights/']],
 [/^(?:fast|fasting)\./,FASTING_PREFIXES],
 [/^(?:food|recipe|meal|favorite|library|selection)\./,LIBRARY_PREFIXES],
 [/^chart\./,['/api/charts','/api/dashboard']],
 [/^repeat\./,REPEAT_PREFIXES],
 [/^snapshot\./,SNAPSHOT_PREFIXES],
];

const EXACT_PATH_INVALIDATIONS=Object.freeze({
 '/api/barcode/save':[...LIBRARY_PREFIXES,...DIARY_PREFIXES],
 '/api/photos/save':DIARY_PREFIXES,
 '/api/diary/tools/save':DIARY_PREFIXES,
 '/api/diary/ingredients/save':DIARY_PREFIXES,
 '/api/note-photos/save':DIARY_PREFIXES,
});

export function invalidationPrefixes(path,body){
 if(path.startsWith('/api/backup/')||path.startsWith('/api/imports/')||path.startsWith('/api/cycle/'))return null;
 if(Object.hasOwn(EXACT_PATH_INVALIDATIONS,path))return EXACT_PATH_INVALIDATIONS[path];
 if(path.startsWith('/api/library/'))return LIBRARY_PREFIXES;
 if(path.startsWith('/api/reminders')||path.startsWith('/api/push/'))return REMINDER_PREFIXES;
 if(path.startsWith('/api/snapshots'))return SNAPSHOT_PREFIXES;
 if(path==='/api/workspace/command'&&typeof body?.type==='string'){
  const type=body.type;
  if(Object.hasOwn(EXACT_COMMAND_INVALIDATIONS,type))return EXACT_COMMAND_INVALIDATIONS[type];
  for(const [pattern,prefixes]of PREFIX_COMMAND_INVALIDATIONS){
   if(pattern.test(type))return prefixes;
  }
 }
 return null;
}

const ACCOUNT_WRITE_PATHS=new Set(['/api/account/update','/api/profile']);
const SIGNED_REVIEW_PATHS=Object.freeze({
 '/api/photos/save':'photo.log',
 '/api/barcode/save':'barcode.log',
});
const PATH_DEFAULT_TYPES=Object.freeze({
 '/api/account/update':'account.name',
 '/api/profile':'account.profile',
 '/api/snapshots/save':'snapshot.add',
 '/api/note-photos/save':'note.photo.save',
});
const REBIND_UNKNOWN_TYPES=new Set(['snapshot.add','note.photo.save']);
const SAVED_DEFINITION_TYPES=new Set(['chart.save','chart.delete','fasting.schedule.save','favorite.set']);

export const isAccountWritePath=path=>ACCOUNT_WRITE_PATHS.has(path);
export const signedReviewKind=path=>Object.hasOwn(SIGNED_REVIEW_PATHS,path)?SIGNED_REVIEW_PATHS[path]:null;
export const resolveCommandType=(path,body)=>body?.type??(Object.hasOwn(PATH_DEFAULT_TYPES,path)?PATH_DEFAULT_TYPES[path]:'photo.log');
export const rebindRevisionWhenUnknown=type=>REBIND_UNKNOWN_TYPES.has(type);
export const isSavedDefinitionCommand=type=>SAVED_DEFINITION_TYPES.has(type);
export const usesNutrientTargetAck=type=>typeof type==='string'&&type.startsWith('nutrientTarget.');
export const isSnapshotCommand=type=>typeof type==='string'&&type.startsWith('snapshot.');

export function overlayAccountPending(value,pending){
 let result=value;
 for(const row of pending){
  if(row.command.type==='account.name'&&typeof row.command.payload?.name==='string')result={...result,name:row.command.payload.name};
  if(row.command.type==='account.profile'&&row.command.payload)result={...result,profile:{...result.profile,...row.command.payload}};
 }
 return result;
}

const singleCreatedIdentity=(row,result,entries)=>{
 const id=entries[0]??result?.records?.biometrics?.[0]?.id??result?.records?.notes?.[0]?.id??result?.item?.id??result?.id;
 return id?{[row.command.operationId]:id}:{};
};

const indexedEntriesIdentity=(row,_result,entries)=>
 Object.fromEntries(entries.map((id,index)=>[`${row.command.operationId}-${index}`,id]));

const librarySaveIdentity=(row,result)=>{
 const id=result?.item?.id??result?.id;
 return id&&(row.command.type!=='library.edit'||row.command.payload.mode==='preserve')?{[row.command.operationId]:id}:{};
};

const selectionReusableIdentity=(row,result)=>{
 const operation=row.command.operationId;
 const collection=row.command.type==='selection.recipe'?'recipes':'meals';
 const id=result?.records?.[collection]?.[0]?.id??result?.item?.id;
 return Object.fromEntries([
  ...(id?[[operation,id]]:[]),
  ...(result.records?.foods??[]).slice(0,row.projection?.reusable?.foods?.length).map((food,index)=>[`${operation}-food-${index}`,food.id]),
 ]);
};

const RECEIPT_IDENTITY_HANDLERS=Object.freeze({
 'barcode.log':(row,_result,entries)=>entries.length?{[row.command.operationId]:entries[0]}:{},
 'food.save':librarySaveIdentity,
 'recipe.save':librarySaveIdentity,
 'meal.save':librarySaveIdentity,
 'library.edit':librarySaveIdentity,
 'selection.recipe':selectionReusableIdentity,
 'selection.meal':selectionReusableIdentity,
 'records.copy':(row,result)=>Object.fromEntries(
  Object.entries(result?.records??{}).flatMap(([collection,rows])=>rows.map((item,index)=>[`${row.command.operationId}-${collection}-${index}`,item.id])),
 ),
 'food.multi.add':(row,result,entries)=>{
  const operation=row.command.operationId;
  if(row.command.payload.destination.kind==='recipe'){
   const recipe=result?.records?.recipes?.[0];
   if(!recipe?.id||recipe.id!==result.item?.id)throw Error('Missing multi-add recipe receipt.');
   return {[operation]:recipe.id};
  }
  if(!result?.records?.entries||!entries.length||entries.length!==row.projection.entries.length||entries.some(id=>typeof id!=='string'||!id)||new Set(entries).size!==entries.length){
   throw Error('Incomplete multi-add entry receipt.');
  }
  return Object.fromEntries(entries.map((id,index)=>[operation+'-'+index,id]));
 },
 'photo.log':indexedEntriesIdentity,
 'meal.log':indexedEntriesIdentity,
 'entry.expand':indexedEntriesIdentity,
 'entry.add':(row,result,entries)=>{
  if(row.command.payload?.mealId&&result?.records?.entries?.some(item=>item.expandedFrom?.parent?.mealId)){
   return indexedEntriesIdentity(row,result,entries);
  }
  return singleCreatedIdentity(row,result,entries);
 },
 'water.add':singleCreatedIdentity,
 'snapshot.add':singleCreatedIdentity,
 'repeat.save':singleCreatedIdentity,
 'note.add':singleCreatedIdentity,
 'note.photo.save':(row,result,entries)=>row.command.payload?.id?{}:singleCreatedIdentity(row,result,entries),
 'exercise.add':singleCreatedIdentity,
 'exercise.catalog.add':singleCreatedIdentity,
});

export function commandReceiptIdentities(row,result){
 const type=row.command.type;
 if(!Object.hasOwn(RECEIPT_IDENTITY_HANDLERS,type))return {};
 const entries=result?.records?.entries?.map(item=>item.id)??result?.entryIds??[];
 return RECEIPT_IDENTITY_HANDLERS[type](row,result,entries);
}
