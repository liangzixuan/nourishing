import {commandReceiptIdentities} from './command-metadata.js';

// Translate record references only. Names, notes and other user text are data.
export function remapWriteReferences(value, identities) {
 if(!value||typeof value!=='object')return value;
 if(Array.isArray(value)){for(const item of value)remapWriteReferences(item,identities);return value;}
 for(const [key,item] of Object.entries(value)){
  if(['id','previousId','entryId','anchorId','foodId','recipeId','mealId'].includes(key)&&typeof item==='string'&&identities[item])value[key]=identities[item];
  else if(['entryIds','memberIds'].includes(key)&&Array.isArray(item))value[key]=item.map(id=>identities[id]??id);
  else if(item&&typeof item==='object')remapWriteReferences(item,identities);
 }
 return value;
}

export function writeReceiptIdentities(row,result){
 return commandReceiptIdentities(row,result);
}

export function remapDiaryReviewIdentities(review,identities){
 for(const ids of Object.values(review?.guard?.libraryIds??{}))for(let i=0;i<ids.length;i++)ids[i]=identities[ids[i]]??ids[i];
}
