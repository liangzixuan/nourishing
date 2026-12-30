import {createHash} from 'node:crypto';
import {Permission,Role} from 'node-appwrite';
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;
export const digest=value=>createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
export const rowId=(...parts)=>digest(parts).slice(0,36);
const invalid=()=>{throw Error('Stored workspace does not match its verified manifest.');};
const POSITION_STEP=1024;

function computeSparsePositions(ids,prevPosById){
 const count=ids.length,positions=new Array(count);
 let prevAnchorIdx=-1,prevAnchorPos=-1;
 for(let i=0;i<count;i++){
  const p=prevPosById.get(ids[i]);
  const runLen=i-prevAnchorIdx-1;
  if(Number.isSafeInteger(p)&&p>=0&&p-prevAnchorPos>runLen){
   if(runLen>0){
    const step=Math.max(1,Math.floor((p-prevAnchorPos)/(runLen+1)));
    for(let k=1;k<=runLen;k++)positions[prevAnchorIdx+k]=prevAnchorPos+k*step;
   }
   positions[i]=p;
   prevAnchorIdx=i;
   prevAnchorPos=p;
  }
 }
 const trailing=count-prevAnchorIdx-1;
 if(trailing>0){
  for(let k=1;k<=trailing;k++){
   positions[prevAnchorIdx+k]=prevAnchorPos<0?(k-1)*POSITION_STEP:prevAnchorPos+k*POSITION_STEP;
  }
 }
 return positions;
}

export function packWorkspace(state,ownerId,generation,{previousRows=null}={}){
 if(!state||typeof state!=='object'||Array.isArray(state)||!ownerId||!generation)throw Error('Workspace and owner identity required.');
 const rows=[],layout={};
 const prevByFamily=new Map();
 if(Array.isArray(previousRows)){
  for(const row of previousRows){
   if(row?.ownerId!==ownerId||row?.generation!==generation||typeof row.family!=='string')continue;
   let map=prevByFamily.get(row.family);
   if(!map){map=new Map();prevByFamily.set(row.family,map);}
   map.set(row.$id,row.position);
  }
 }
 for(const [family,value]of Object.entries(state)){
   const array=Array.isArray(value),items=array?value:[value];
   const seen=new Set();
   const sourceIds=items.map((item,idx)=>{
    const sourceId=array&&typeof item?.id==='string'?item.id:String(idx);
    if(seen.has(sourceId))throw Error(`Duplicate identity in ${family}.`);
    seen.add(sourceId);
    return sourceId;
   });
   const rowIds=sourceIds.map(sourceId=>rowId(ownerId,generation,family,sourceId));
   const canSparse=Boolean(previousRows)&&array&&items.length>0&&items.every(item=>typeof item?.id==='string');
   const positions=canSparse?computeSparsePositions(rowIds,prevByFamily.get(family)??new Map()):items.map((_,idx)=>idx);
   const sparse=positions.some((pos,idx)=>pos!==idx);
   layout[family]={
    array,
    count:items.length,
    digest:digest(value),
    ...(sparse?{posDigest:digest(positions)}:{}),
   };
   for(let idx=0;idx<items.length;idx++){
     const item=items[idx],sourceId=sourceIds[idx],position=positions[idx];
     const payload=JSON.stringify(item);
     rows.push({$id:rowIds[idx],$permissions:[Permission.read(Role.user(ownerId))],ownerId,generation,family,sourceId,position,day:array&&typeof item?.date==='string'?item.date:'',payload,digest:digest(item)});
   }
 }
 return {head:{ownerId,generation,layout:JSON.stringify(layout),digest:digest(state)},rows};
}

function verifyFamilyRows(head,family,spec,selected,seen){
 const {array,count,posDigest,digest:familyDigest}=spec;
 if(selected.length!==count)invalid();
 if(posDigest!==undefined){
  if(!array)invalid();
  const actualPositions=selected.map(row=>row.position);
  for(let i=0;i<actualPositions.length;i++){
   if(!Number.isSafeInteger(actualPositions[i])||actualPositions[i]<0||(i>0&&actualPositions[i]<=actualPositions[i-1]))invalid();
  }
  if(digest(actualPositions)!==posDigest)invalid();
 }
 const values=selected.map((row,index)=>{
  const validPos=posDigest!==undefined?true:row.position===index;
  if(row.ownerId!==head.ownerId||row.generation!==head.generation||!validPos||row.$id!==rowId(head.ownerId,head.generation,family,row.sourceId)||seen.has(row.$id))invalid();
  seen.add(row.$id);
  const value=JSON.parse(row.payload);
  if(digest(value)!==row.digest)invalid();
  if(row.sourceId!==(array&&typeof value?.id==='string'?value.id:String(index)))invalid();
  if(row.day!==(array&&typeof value?.date==='string'?value.date:''))invalid();
  return value;
 });
 const out=array?values:values[0];
 if(familyDigest!==undefined&&digest(out)!==familyDigest)invalid();
 return out;
}

export function unpackWorkspace(head,rows){
 const layout=JSON.parse(head.layout),result={},seen=new Set();
 if(rows.length!==Object.values(layout).reduce((n,v)=>n+v.count,0))invalid();
 for(const [family,spec]of Object.entries(layout)){
   const selected=rows.filter(row=>row.family===family).sort((a,b)=>a.position-b.position);
   const out=verifyFamilyRows(head,family,spec,selected,seen);
   Object.defineProperty(result,family,{value:out,enumerable:true,writable:true,configurable:true});
 }
 if(digest(result)!==head.digest)invalid();return result;
}

export function unpackPartialWorkspace(head,rows,{baseState={},families=[],dated=null}={}){
 const layout=JSON.parse(head.layout),result=structuredClone(baseState),seen=new Set();
 for(const family of families){
  const spec=layout[family];
  if(!spec)continue;
  const selected=rows.filter(row=>row.family===family).sort((a,b)=>a.position-b.position);
  Object.defineProperty(result,family,{
   value:verifyFamilyRows(head,family,spec,selected,seen),
   enumerable:true,
   writable:true,
   configurable:true,
  });
 }
 if(dated?.families?.length&&dated?.days?.length){
  const allowedDays=new Set(dated.days);
  for(const family of dated.families){
   const spec=layout[family];
   if(!spec){result[family]=[];continue;}
   if(!spec.array)invalid();
   const selected=rows
    .filter(row=>row.family===family&&allowedDays.has(row.day))
    .sort((a,b)=>(a.position-b.position)||a.$id.localeCompare(b.$id));
   if(spec.count===0&&selected.length>0)invalid();
   const values=selected.map((row,index)=>{
    if(
     row.ownerId!==head.ownerId||
     row.generation!==head.generation||
     !Number.isSafeInteger(row.position)||
     row.position<0||
     (index>0&&row.position<=selected[index-1].position)||
     row.$id!==rowId(head.ownerId,head.generation,family,row.sourceId)||
     seen.has(row.$id)
    )invalid();
    seen.add(row.$id);
    const value=JSON.parse(row.payload);
    if(digest(value)!==row.digest)invalid();
    if(typeof value?.id==='string'&&row.sourceId!==value.id)invalid();
    if(row.day!==(typeof value?.date==='string'?value.date:''))invalid();
    return value;
   });
   Object.defineProperty(result,family,{value:values,enumerable:true,writable:true,configurable:true});
  }
 }
 return result;
}
export const searchTerms=value=>value.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').match(/[\p{L}\p{N}]+/gu)??[];
export function catalogRow(input,generation){
 const body=JSON.parse(input.body),compact=JSON.parse(input.compact);JSON.parse(input.original);
 if(body.id!==input.id||compact.id!==input.id)throw Error('Catalog source identity mismatch.');
 return {$id:rowId(generation,input.id),$permissions:[Permission.read(Role.users())],generation,sourceId:input.id,name:input.name,searchText:' '+searchTerms(input.search_text).join(' '),priority:input.priority,payload:input.body,original:input.original,compact:input.compact,digest:digest(input)};
}
