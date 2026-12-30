import {offlineFailure} from './offline-errors.js';
import {changeOfflineCopy} from './offline-store.js';

export const MAX_CONFLICT_STASH=50;
const REDACTED_KEYS=new Set(['password','oldPassword','confirmPassword','reviewToken']);

function sanitizeConflictPayload(value,depth=0){
 if(depth>6||value===null||value===undefined)return value??null;
 if(typeof value==='string')return value.startsWith('data:')?'[media omitted]':value.length>4000?value.slice(0,4000)+'…':value;
 if(typeof value!=='object')return value;
 if(Array.isArray(value))return value.slice(0,50).map(item=>sanitizeConflictPayload(item,depth+1));
 const out={};
 for(const [key,child]of Object.entries(value)){
  if(REDACTED_KEYS.has(key))continue;
  out[key]=key==='dataUrl'?'[media omitted]':sanitizeConflictPayload(child,depth+1);
 }
 return out;
}

export async function retryOfflineChange(copy,id){return changeOfflineCopy(copy.ticket,current=>{const row=current.pending.find(row=>row.command.operationId===id);if(!row||!['conflict','unknown'].includes(row.status))throw offlineFailure('noLongerPending');if(row.command.ownerId!==current.ownerId||row.command.generation&&row.command.generation!==current.snapshot?.identity.generation)throw offlineFailure('olderDiary');row.status='pending';row.error=null;delete row.messageKey;delete row.errorCode;delete row.errorStatus;return current;});}
export async function discardOfflineChange(copy,id,rejection=null){
 return changeOfflineCopy(copy.ticket,current=>{
  const isSnapshot=current.pending.some(row=>row.command.operationId===id&&row.command.type==='snapshot.add');
  const dependent=row=>isSnapshot&&['snapshot.update','snapshot.delete'].includes(row.command.type)&&row.command.payload.id===id;
  const shouldRemove=row=>row.command.operationId===id||dependent(row);
  if(rejection){
   const rejectedAt=new Date().toISOString();
   const stashed=current.pending.filter(shouldRemove).map(row=>({
    id:row.command.operationId,
    type:row.command.type,
    path:row.transport?.path??'/api/offline/commands',
    payload:sanitizeConflictPayload(row.command.payload),
    createdAt:row.createdAt??null,
    rejectedAt,
    status:Number.isInteger(rejection.status)?rejection.status:null,
    errorCode:typeof rejection.errorCode==='string'?rejection.errorCode:null,
    error:typeof rejection.message==='string'&&rejection.message?rejection.message:'Rejected by server.',
   }));
   if(stashed.length){
    current.conflictStash=[...(Array.isArray(current.conflictStash)?current.conflictStash:[]),...stashed].slice(-MAX_CONFLICT_STASH);
   }
  }
  current.pending=current.pending.filter(row=>!shouldRemove(row));
  return current;
 });
}
