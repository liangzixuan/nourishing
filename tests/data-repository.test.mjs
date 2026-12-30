import test from 'node:test';
import assert from 'node:assert/strict';
import {createDataRepository} from '../server/data-repository.mjs';
test('catalog pagination ignores provider count caps and detects the last page',async()=>{
 let size=6;
 const db={async getRow(){return {generation:'catalog',count:34885};},async listRows(){return {total:5000,rows:Array.from({length:size},(_,i)=>({compact:JSON.stringify({id:`food-${i}`})}))};}};
 const repo=createDataRepository(db,'owner');
 const beyondCap=await repo.search({query:'rice',offset:5000,limit:5});
 assert.equal(beyondCap.items.length,5);assert.equal(beyondCap.nextOffset,5005);assert.equal(beyondCap.total,null);
 size=5;const last=await repo.search({query:'',offset:34880,limit:5});assert.equal(last.nextOffset,null);assert.equal(last.total,34885);
});

test('catalog page details cap canonical bytes and preserve each selected source record',async()=>{
 const {diaryStoreFixture}=await import('./fixtures/diary-store.mjs');
 const {initialState}=await import('../server/domain/workspace.mjs');
 const {rowId}=await import('../server/data-codec.mjs');
 const store=diaryStoreFixture(initialState()),head='gen';
 store.table('catalog_heads').set('active',{generation:head});
 const foods=[{id:'a',nutrients:{sodium:0},source:{attribution:'source'},portions:[]},{id:'b',notes:'x'.repeat(1024*1024)}];
 for(const food of foods){
   const id=rowId(head,food.id);
   store.table('catalog_foods').set(id,{$id:id,generation:head,sourceId:food.id,payload:JSON.stringify(food)});
 }
 const repo=createDataRepository(store.db,'fixture');
 assert.deepEqual(await repo.catalogFoodDetails(['a','b','missing']),{generation:head,foods:[foods[0]]});
});

test('selective owner_family_day diary reads skip historical entries while preserving canonical revision',async()=>{
 const {diaryStoreFixture}=await import('./fixtures/diary-store.mjs');
 const {initialState,act}=await import('../server/domain/workspace.mjs');
 const {digest}=await import('../server/data-codec.mjs');
 const state=initialState();
 const food=act(state,'food.save',{name:'Oats',serving:'100 g',grams:100,nutrients:{calories:380,protein:13,carbs:67,fat:7}});
 for(let d=0;d<250;d++){
  const day=new Date(Date.UTC(2026,0,1)+d*86400_000).toISOString().slice(0,10);
  act(state,'entry.add',{foodId:food.id,date:day,group:'Breakfast',quantity:100,unit:'g'});
  act(state,'note.add',{date:day,text:`Note ${d}`});
 }
 const targetDay='2026-06-15';
 const store=diaryStoreFixture(state,'fixture');
 let rowsReturned=0;
 const origList=store.db.listRows.bind(store.db);
 store.db.listRows=async input=>{
  const page=await origList(input);
  if(input.tableId==='workspace_records')rowsReturned+=page.rows.length;
  return page;
 };
 const repo=createDataRepository(store.db,'fixture');
 const clock={now:new Date('2026-06-15T12:00:00Z'),timeZone:'UTC'};
 const selective=await repo.diary(targetDay,clock);
 const canonical=repo.diaryFromState(state,targetDay,clock);
 assert.equal(selective.revision,digest(state));
 assert.deepEqual(selective,canonical);
 assert.ok(rowsReturned<60,`Expected <60 rows read via owner_family_day index, got ${rowsReturned}`);
});
