import test from 'node:test';
import assert from 'node:assert/strict';
import {packWorkspace,unpackWorkspace,unpackPartialWorkspace,catalogRow,searchTerms,digest} from '../server/data-codec.mjs';
const state={version:1,profile:{name:'Example'},settings:{groups:['Lunch']},foods:[{id:'same:/食',nutrients:{calories:123.45,fiber:null},source:{original:'kept'}}],entries:[{id:'same:/食',date:'2026-11-14',foodId:'same:/食',amount:1}],notes:[],future:{value:false}};
test('workspace rows preserve all JSON facts, order, empty collections, unknowns, and opaque IDs',()=>{
 const packed=packWorkspace(state,'owner-a','import-a');
 assert.deepEqual(unpackWorkspace(packed.head,packed.rows),state);
 assert.equal(packed.head.digest,digest(state));
 assert.ok(packed.rows.every(row=>row.$id.length<=36&&!row.$id.includes('/')));
 assert.ok(packed.rows.every(row=>row.$permissions.length===1&&row.$permissions[0].includes('owner-a')));
 assert.notEqual(packed.rows[0].$id,packWorkspace(state,'owner-b','import-a').rows[0].$id);
});
test('restore rejects missing, duplicate, altered, foreign, and misordered record projections',()=>{
 const {head,rows}=packWorkspace(state,'owner-a','import-a');
 for(const bad of [rows.slice(1),[...rows,rows[0]],rows.map((r,i)=>i? r:{...r,payload:'null'}),rows.map((r,i)=>i?r:{...r,ownerId:'owner-b'}),rows.map((r,i)=>i?r:{...r,position:99})])assert.throws(()=>unpackWorkspace(head,bad));
 assert.throws(()=>packWorkspace({...state,foods:[state.foods[0],state.foods[0]]},'owner-a','import-a'),/Duplicate/);
});
test('catalog retains normalized, original, compact, and source identities independently',()=>{
 const input={id:'fdc:123',name:'Crème rice',search_text:'Crème rice USDA',priority:2,body:JSON.stringify({id:'fdc:123',name:'Crème rice',nutrients:{salt:null}}),original:'{"source": 12}',compact:'{"id":"fdc:123","name":"Crème rice"}'};
 const row=catalogRow(input,'catalog-a');
 assert.equal(row.original,input.original);assert.equal(row.payload,input.body);assert.equal(row.sourceId,input.id);
 assert.equal(row.searchText,' creme rice usda');assert.equal(row.digest,digest({...input}));
 assert.deepEqual(searchTerms('  CRÈME ri '),['creme','ri']);assert.deepEqual(searchTerms('!?'),[]);
});

test('incremental sparse positions eliminate O(N) row shifts on delete, append and interior splice',()=>{
 const base={
  version:1,
  profile:{name:'Example'},
  settings:{groups:['Lunch']},
  foods:[{id:'f1',nutrients:{calories:100}}],
  entries:Array.from({length:200},(_,i)=>({id:`e-${i}`,date:'2026-11-14',foodId:'f1',amount:1})),
  notes:[],
 };
 const initial=packWorkspace(base,'owner-a','gen-1');
 // Re-space once via append so entries gain 1024-step monotonic gaps, or delete directly from dense 0..199:
 const afterDeleteState={...base,entries:base.entries.slice(1)};
 const afterDelete=packWorkspace(afterDeleteState,'owner-a','gen-1',{previousRows:initial.rows});
 assert.deepEqual(unpackWorkspace(afterDelete.head,afterDelete.rows),afterDeleteState);
 assert.equal(afterDelete.head.digest,digest(afterDeleteState));

 const oldById=new Map(initial.rows.map(r=>[r.$id,r]));
 const changedUpdates=afterDelete.rows.filter(r=>{const p=oldById.get(r.$id);return p&&(p.position!==r.position||p.digest!==r.digest);});
 assert.equal(changedUpdates.length,0,'Deleting entry 0 must not shift or update any of the 199 remaining entries');

 // Append 2 entries -> 0 updates to existing 199 entries.
 const afterAppendState={...afterDeleteState,entries:[...afterDeleteState.entries,{id:'e-200',date:'2026-11-15',foodId:'f1',amount:2},{id:'e-201',date:'2026-11-15',foodId:'f1',amount:3}]};
 const afterAppend=packWorkspace(afterAppendState,'owner-a','gen-1',{previousRows:afterDelete.rows});
 assert.deepEqual(unpackWorkspace(afterAppend.head,afterAppend.rows),afterAppendState);
 const prevById2=new Map(afterDelete.rows.map(r=>[r.$id,r]));
 assert.equal(afterAppend.rows.filter(r=>{const p=prevById2.get(r.$id);return p&&(p.position!==r.position||p.digest!==r.digest);}).length,0);

 // Splice 3 items between e-200 (pos 200+1024) and e-201 (pos 200+2048) -> 0 updates on e-1..e-199 or e-201!
 const idx201=afterAppendState.entries.findIndex(e=>e.id==='e-201');
 const splicedEntries=[
  ...afterAppendState.entries.slice(0,idx201),
  {id:'s-1',date:'2026-11-15',foodId:'f1',amount:1},
  {id:'s-2',date:'2026-11-15',foodId:'f1',amount:1},
  {id:'s-3',date:'2026-11-15',foodId:'f1',amount:1},
  ...afterAppendState.entries.slice(idx201),
 ];
 const afterSpliceState={...afterAppendState,entries:splicedEntries};
 const afterSplice=packWorkspace(afterSpliceState,'owner-a','gen-1',{previousRows:afterAppend.rows});
 assert.deepEqual(unpackWorkspace(afterSplice.head,afterSplice.rows),afterSpliceState);
 const prevById3=new Map(afterAppend.rows.map(r=>[r.$id,r]));
 assert.equal(afterSplice.rows.filter(r=>{const p=prevById3.get(r.$id);return p&&(p.position!==r.position||p.digest!==r.digest);}).length,0);

 // Tampering with a sparse position must fail verification.
 const tampered=afterSplice.rows.map(r=>r.sourceId==='e-201'?{...r,position:r.position+1}:r);
 assert.throws(()=>unpackWorkspace(afterSplice.head,tampered));

 // Partial day unpack verifies per-family and dated slice integrity.
 const partial=unpackPartialWorkspace(afterSplice.head,afterSplice.rows.filter(r=>['version','profile','settings','foods'].includes(r.family)||(r.family==='entries'&&r.day==='2026-11-15')),{
  baseState:{version:1,entries:[],notes:[]},
  families:['version','profile','settings','foods'],
  dated:{families:['entries'],days:['2026-11-15']},
 });
 assert.equal(partial.entries.length,5);
 assert.deepEqual(partial.entries.map(e=>e.id),['e-200','s-1','s-2','s-3','e-201']);
});
