import {Query} from 'node-appwrite';
import {unpackPartialWorkspace} from './data-codec.mjs';
import {initialState} from './domain/workspace.mjs';
import {pushFail} from './web-push.mjs';

const REMINDER_FAMILIES=['version','profile','settings','biometrics','fasts','fastingPlan'];
const args=(tableId,id)=>({databaseId:'nourishing',tableId,rowId:id});
const optional=async work=>{try{return await work();}catch(error){if(error.code===404)return null;throw error;}};
const conflict=()=>pushFail('Workspace changed. Try again.',409);

function activeUtcDays(now){
 const ts=now instanceof Date?+now:Number.isFinite(now)?Number(now):Date.now();
 return [-86_400_000,0,86_400_000].map(delta=>new Date(ts+delta).toISOString().slice(0,10));
}

async function listSlice(db,owner,generation,filters){
 const rows=[];let after=null;
 do{
  const page=await db.listRows({
   databaseId:'nourishing',
   tableId:'workspace_records',
   queries:[
    Query.equal('ownerId',owner),
    Query.equal('generation',generation),
    ...filters,
    Query.orderAsc('$id'),
    Query.limit(100),
    ...(after?[Query.cursorAfter(after)]:[]),
   ],
   total:false,
  });
  rows.push(...page.rows);
  after=page.rows.length===100?page.rows.at(-1).$id:null;
 }while(after);
 return rows;
}

export async function readReminderWorkspace(db,owner,{now=null,includeEntries=Boolean(now)}={}){
 const dated=includeEntries?{families:['entries'],days:activeUtcDays(now)}:null;
 for(let attempt=0;attempt<3;attempt++){
  const head=await optional(()=>db.getRow(args('workspace_heads',owner)));
  if(!head)return {head:null,state:initialState()};
  if(head.ownerId!==owner)pushFail('Workspace unavailable.',404);
  const batches=await Promise.all([
   listSlice(db,owner,head.generation,[Query.equal('family',REMINDER_FAMILIES)]),
   ...(dated?[listSlice(db,owner,head.generation,[Query.equal('family',dated.families),Query.equal('day',dated.days)])]:[]),
  ]);
  const latest=await db.getRow(args('workspace_heads',owner));
  if(head.digest===latest.digest&&head.generation===latest.generation){
   const merged=[],seen=new Set();
   for(const batch of batches)for(const row of batch)if(!seen.has(row.$id)){seen.add(row.$id);merged.push(row);}
   return {
    head:latest,
    state:unpackPartialWorkspace(head,merged,{baseState:initialState(),families:REMINDER_FAMILIES,dated}),
   };
  }
 }
 conflict();
}
