import test from 'node:test';
import assert from 'node:assert/strict';
import {initialState,act} from '../server/domain/workspace.mjs';
import {parseTextFoodLog,parseNaturalTextFoodLog,applyTextLog} from '../server/text-log.mjs';
import {createCloudTextLogAnalyzer} from '../server/cloud-text-log.mjs';
import {parseTextLog} from '../server/domain/text-log.mjs';
import {recipeImportCatalog} from '../server/recipe-import.mjs';
import {applyWorkspaceCommand,captureActionFoods} from '../server/workspace-commands.mjs';

const catalog={get:()=>null,projectInsights:()=>[]};
function fixture(){const state=initialState();state.foods=[];const id=act(state,'food.save',{name:'Rice, cooked',serving:'100 g',grams:100,nutrients:{calories:130}}).id;return {state,id};}
test('text parser retains source line matching and exact quantities without mutating diary',()=>{
 const {state,id}=fixture(),before=structuredClone(state),input={originalText:'150 g cooked rice\n200 g cooked rice'};
 const view=parseTextFoodLog(state,catalog,input),source=parseTextLog(input,{foodCatalog:recipeImportCatalog(catalog),foods:state.foods});
 assert.deepEqual(state,before);assert.equal(view.rows.length,2);assert.equal(view.rows[0].foodId,id);assert.deepEqual(view.rows[0].quantity,{quantity:150,unit:'g'});assert.deepEqual(view.rows[1].quantity,{quantity:200,unit:'g'});
 assert.deepEqual(view.rows.map(row=>row.candidates),source.rows.map(row=>row.candidates));assert.match(view.revision,/^[a-f0-9]{64}$/);
 const rows=view.rows.map(row=>({foodId:row.foodId,...row.quantity}));applyWorkspaceCommand(state,captureActionFoods(state,{type:'meal.log',payload:{date:'2026-11-15',time:'12:00',group:'Lunch',rows}},new Map()));assert.equal(state.entries.length,2);assert.equal(state.entries[0].quantity,150);assert.equal(state.entries[0].unit,'g');
});
test('missing quantities, alternatives and unsupported volume stay unresolved',()=>{
 const {state}=fixture();for(const originalText of ['cooked rice','1 cup cooked rice','2 servings cooked rice','100 g cooked rice or pasta']){const view=parseTextFoodLog(state,catalog,{originalText});assert.ok(!view.rows[0].foodId||view.rows[0].quantity===null,originalText);}
});
test('text limits, blank input and unsupported request metadata fail closed',()=>{
 const {state}=fixture();for(const input of [{originalText:''},{originalText:'x'.repeat(10001)},{originalText:Array(31).fill('1 g rice').join('\n')},{originalText:'100 g rice',provider:'Codex CLI'},null])assert.throws(()=>parseTextFoodLog(state,catalog,input),error=>error.status===400);
});
test('public catalog matches retain source facts and are captured only when logging',()=>{
 const state=initialState();state.foods=[];const food={id:'usda:fixture:12',name:'Milk',serving:'100 g',grams:100,portions:[{id:'cup',label:'1 cup',grams:244}],nutrients:{calories:61},readOnly:true,sample:false,source:{name:'USDA fixture',datasetId:'fixture',fdcId:12}};
 const publicCatalog={get:id=>id===food.id?food:null,projectInsights:()=>[food]},result=parseTextFoodLog(state,publicCatalog,{originalText:'100 g milk'});assert.equal(state.foods.length,0);assert.equal(result.rows[0].foodId,food.id);assert.ok(result.rows[0].quantity);
 const action=captureActionFoods(state,{type:'text.log',payload:{originalText:result.originalText,date:'2026-11-15',time:'12:00',group:'Lunch',rows:[{foodId:food.id,...result.rows[0].quantity,lineIndex:0,confirmed:true}]}},new Map([[food.id,food]]));applyWorkspaceCommand(state,action);assert.equal(state.entries.length,1);assert.deepEqual(state.foods[0].source,food.source);assert.equal(state.foods[0].readOnly,true);assert.equal(state.entries[0].textReview.rows[0].selection.kind,'catalog');
});
test('reviewed text save retains literal source, confirmed edits and manual additions',()=>{
 const {state,id}=fixture(),originalText='150 g cooked rice\n200 g cooked rice',input={originalText,date:'2026-11-15',time:'12:00',group:'Lunch',rows:[{foodId:id,quantity:175,unit:'g',lineIndex:0,confirmed:true},{foodId:id,amount:1,confirmed:true}]};
 const result=applyTextLog(state,input);assert.equal(result.entryIds.length,2);const first=state.entries[0].textReview;assert.equal(first.originalText,originalText);assert.equal(first.observations[0].phrase,'150 g cooked rice');assert.deepEqual(first.observations[0].override,{quantity:175,unit:'g'});assert.equal(first.rows[0].quantity,175);assert.equal(first.rows[0].confirmed,true);assert.equal(state.entries[1].textReview.observations[0].phrase,null);
});
test('invalid text provenance and quantity reject atomically',()=>{
 const {state,id}=fixture(),base={originalText:'150 g cooked rice\n200 g cooked rice',date:'2026-11-15',time:'12:00',group:'Lunch'},row={foodId:id,quantity:150,unit:'g',lineIndex:0,confirmed:true},before=structuredClone(state);
 for(const rows of [[{...row,confirmed:false}],[{...row,lineIndex:2}],[row,row],[{...row,lineIndex:1},row],[row,{...row,lineIndex:1,unit:'cups'}],[{...row,provider:'AI'}]]){assert.throws(()=>applyTextLog(state,{...base,rows}),error=>error.status===400);assert.deepEqual(state,before);}
});

test('natural-language parser splits conversational and multilingual sentences via Gemini, bypasses clean lines, and saves atomically',async()=>{
 const state=initialState();state.foods=[];
 const eggId=act(state,'food.save',{name:'Egg, whole, cooked, hard-boiled',serving:'100 g',grams:100,portions:[{id:'large',label:'1 large',grams:50}],nutrients:{calories:155,protein:13}}).id;
 const riceId=act(state,'food.save',{name:'Rice, cooked',serving:'100 g',grams:100,nutrients:{calories:130,carbs:28}}).id;
 const milkFood={id:'usda:fixture:12',name:'Milk, whole',serving:'100 g',grams:100,portions:[{id:'cup',label:'1 cup',grams:244}],nutrients:{calories:61,protein:3.2},readOnly:true,sample:false,source:{name:'USDA fixture',datasetId:'fixture',fdcId:12}};
 const publicCatalog={get:id=>id===milkFood.id?milkFood:null,projectInsights:()=>[milkFood]};

 let llmCalls=0,budgetChecks=0;
 const analyzer=createCloudTextLogAnalyzer({
  apiKey:'synthetic-gemini-key',
  clientFactory:async()=>({
   interactions:{
    async create(req){
     llmCalls++;
     assert.equal(req.store,false);
     return {
      status:'completed',
      output_text:JSON.stringify({
       items:[
        {sourcePhrase:'两个水煮蛋',foodQuery:'Egg, whole, cooked, hard-boiled',preparation:'hard-boiled',quantity:2,unit:'large'},
        {sourcePhrase:'150g米饭',foodQuery:'Rice, cooked',preparation:'cooked',quantity:150,unit:'g'},
        {sourcePhrase:'一杯牛奶',foodQuery:'Milk, whole',preparation:'',quantity:1,unit:'cup'},
       ],
      }),
     };
    },
   },
  }),
 });

 // Clean structured lines bypass Gemini completely (0 LLM calls, 0 budget checks).
 const fast=await parseNaturalTextFoodLog(state,publicCatalog,{originalText:'150 g cooked rice'},{analyzer,checkBudget:async()=>{budgetChecks++;}});
 assert.equal(llmCalls,0);
 assert.equal(budgetChecks,0);
 assert.equal(fast.rows[0].foodId,riceId);
 assert.equal(fast.rows[0].lineIndex,0);

 // Conversational Chinese sentence invokes quarantined Gemini extractor and resolves catalog/library foods.
 const sentence='早饭吃了两个水煮蛋、150g米饭和一杯牛奶';
 const parsed=await parseNaturalTextFoodLog(state,publicCatalog,{originalText:sentence},{analyzer,checkBudget:async()=>{budgetChecks++;}});
 assert.equal(llmCalls,1);
 assert.equal(budgetChecks,1);
 assert.equal(parsed.rows.length,3);
 assert.equal(parsed.rows[0].foodId,eggId);
 assert.equal(parsed.rows[0].phrase,'两个水煮蛋');
 assert.equal(parsed.rows[1].foodId,riceId);
 assert.deepEqual(parsed.rows[1].quantity,{quantity:150,unit:'g'});
 assert.equal(parsed.rows[2].foodId,milkFood.id);
 assert.equal(parsed.rows[2].lineIndex,undefined);

 // Save all 3 extracted items through workspace command `text.log` without failing single-line bounds.
 const saveRows=parsed.rows.map(row=>({
  foodId:row.foodId,
  ...(row.quantity??{amount:1}),
  ...(row.lineIndex!==undefined?{lineIndex:row.lineIndex}:{}),
  confirmed:true,
 }));
 const action=captureActionFoods(state,{type:'text.log',payload:{originalText:sentence,date:'2026-11-15',time:'08:00',group:'Breakfast',rows:saveRows}},new Map([[milkFood.id,milkFood]]));
 applyWorkspaceCommand(state,action);
 assert.equal(state.entries.length,3);
 assert.equal(state.entries[1].quantity,150);

 // Budget exhaustion or provider outage gracefully falls back to deterministic local parsing.
 const fallback=await parseNaturalTextFoodLog(state,publicCatalog,{originalText:'100 g cooked rice and unknown snack'},{
  analyzer,
  checkBudget:async()=>{throw Object.assign(Error('Rate limited'),{code:429});},
 });
 assert.equal(llmCalls,1);
 assert.equal(fallback.rows.length,1);
});
