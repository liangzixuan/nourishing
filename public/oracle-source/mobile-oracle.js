import {AnchoredMenu} from './anchored-menu.js';
import {enableDialogLightDismiss} from '../dialog-light-dismiss.js';
import {escape as e,symbol} from './ui.js';
import {formatMessage} from '../report-source/public/message-format.js';
import {nutrientDisplayName} from '../report-source/public/nutrient-language.js';
import {CatalogSearch} from '../food-search-source/catalog-search.js';
// Keep each filter bound to its category ID, including when national catalogs use the same name.
function categoryChoices(rows,language){
 const names=new Set(),duplicates=new Set();
 for(const {name} of rows){if(names.has(name))duplicates.add(name);names.add(name);}
 const custom=formatMessage(language,'mobileFoods.foods');
 return rows.map(row=>{
  const source=row.origin==='custom'?custom:row.sourceNames?.join(' / ');
  const label=duplicates.has(row.name)?`${row.name} (${source||row.id})`:row.name;
  return {...row,label};
 });
}
export class MobileOracle{
 constructor({root,header,request,nutrients,options,onOptions,onBack,icon,language,targets}){
  Object.assign(this,{root,header,request,nutrients,onOptions,onBack,icon,language,targets});this.m=(key)=>formatMessage(language,'mobileOracle.'+key);this.options={categoryMode:'all',categoryIds:[],includeUncategorized:false,...options};this.abort=new AbortController();this.categories=[];this.disposed=false;this.dialog=null;
  this.search=new CatalogSearch({append:true,fetchPage:(_,page,signal)=>this.fetch(page,signal),onChange:()=>{if(this.search.result)this.categories=categoryChoices(this.search.result.categories??[],this.language);if(this.screen==='results')this.renderResults()}});
  this.render();this.metadata();
 }
 fetch({offset=0,limit=25},signal){
  const {nutrient,basis,categoryMode,categoryIds,includeUncategorized}=this.options;
  return this.request({nutrient,basis,categoryMode,categoryIds,includeUncategorized,query:'',offset,limit},signal);
 }
 async metadata(){this.metadataError="";this.metadataPending=true;try{const data=await this.fetch({limit:1},this.abort.signal);if(this.disposed)return;this.metadataPending=false;this.categories=categoryChoices(data.categories??[],this.language);if(this.screen==='categories')this.renderCategories();else if(!this.screen)this.render()}catch(error){if(!this.disposed&&error.name!=='AbortError'){this.metadataPending=false;this.metadataError=error.message;if(this.screen==='categories')this.renderCategories()}}}
 button(label,attribute){return `<button type="button" ${attribute}>${label}</button>`}
 heading(title,close=false){return `<header class="mo-header">${this.button(this.icon(close?'close':'back'),`data-mo-close aria-label="${e(this.m(close?'close':'back'))}"`)}<${close?'h2':'h1'}>${e(title)}</${close?'h2':'h1'}>${close?'<span></span>':this.button(symbol('help'),`data-mo-help aria-label="${e(this.m('help'))}"`)}</header>`}
 searchHeader(title,content,query){
  const expanded=this.dialog.querySelector('.mo-search-tools details')?.open??Boolean(query);
  const label=query?this.m('search')+' · '+query:this.m('search');
  return `<div class="mo-search-tools">${this.heading(title,true)}<details${expanded?' open':''}><summary aria-label="${e(label)}">${symbol('search')}</summary>${content}</details></div>`;
 }
 select(attribute,values,current){return `<select ${attribute}>${values.map(([value,label])=>`<option value="${e(value)}" ${value===current?'selected':''}>${e(label)}</option>`).join('')}</select>`}
 nutrientChoices(){return this.nutrients.map(n=>[n.id,nutrientDisplayName(n,this.language)]).sort((a,b)=>a[1].localeCompare(b[1],this.language))}
 rankingChoices(){return [['oracle',this.m('oracle')],['100kcal',this.m('calorie')],['100g',this.m('gram')],['portion',this.m('portion')]]}
 picker(field,values,current){return this.button(`<span id="mo-${field}-value">${e(values.find(([id])=>id===current)?.[1]??'—')}</span><span class="mo-picker-arrow" aria-hidden="true"></span>`,`data-mo-${field} class="mo-picker" aria-haspopup="menu" aria-expanded="false" aria-labelledby="mo-${field}-label mo-${field}-value"`)}
 openSelector(field,values,origin){
  this.closeSelector();origin.setAttribute('aria-expanded','true');let menu;
  const navigation=document.querySelector('.dc-bottom,.app-nav'),bottom=navigation?.getBoundingClientRect().top;
  menu=new AnchoredMenu({origin,anchor:origin,bounds:{top:this.header.getBoundingClientRect().bottom,bottom:bottom>0?bottom:innerHeight},className:'mo-select-menu',searchable:field==='nutrient',label:this.m(field==='nutrient'?'nutrient':'rankedBy'),items:values.map(([id,label])=>({id,label,selected:id===this.options[field]})),
   onChoose:id=>{if(this.disposed)return;this.options[field]=id;this.update();this.render();this.root.querySelector('[data-mo-'+field+']').focus();},
   onClose:()=>{origin.setAttribute('aria-expanded','false');if(this.menu===menu)this.menu=null;}});this.menu=menu;
 }
 closeSelector(){this.menu?.close();this.menu=null}
 update(){this.onOptions(structuredClone(this.options))}
 render(){this.closeSelector();const m=this.m,o=this.options;this.header.innerHTML=this.heading(m('title'));this.header.querySelector('[data-mo-close]').onclick=this.onBack;this.header.querySelector('[data-mo-help]').onclick=()=>this.open('help');
  this.root.innerHTML=`<div class="mo-home"><p class="mo-intro">${e(m('introduction'))}</p><h2>${e(m('newSearch'))}</h2><section class="mo-controls"><div class="mo-row"><strong id="mo-nutrient-label">${e(m('nutrient'))}</strong>${this.picker('nutrient',this.nutrientChoices(),o.nutrient)}</div><div class="mo-row"><strong id="mo-basis-label">${e(m('rankedBy'))}</strong>${this.picker('basis',this.rankingChoices(),o.basis)}</div><label class="mo-row"><strong>${e(m('all'))}</strong><input type="checkbox" role="switch" data-mo-all ${o.categoryMode==='all'?'checked':''}></label>${o.categoryMode==='all'?'':this.button(`<strong>${e(m('categories'))}</strong><small>${e(this.categories.filter(c=>o.categoryIds.includes(c.id)).map(c=>c.label).join(', '))}</small>`,'data-mo-categories class="mo-category-button"')}</section>${this.button(e(m('search')),'data-mo-search class="mo-primary"')}</div>`;
  this.root.querySelector('[data-mo-nutrient]').onclick=event=>this.openSelector('nutrient',this.nutrientChoices(),event.currentTarget);this.root.querySelector('[data-mo-basis]').onclick=event=>this.openSelector('basis',this.rankingChoices(),event.currentTarget);this.root.querySelector('[data-mo-all]').onchange=event=>{o.categoryMode=event.target.checked?'all':'include';this.update();this.render();this.root.querySelector('[data-mo-all]').focus({preventScroll:true})};this.root.querySelector('[data-mo-categories]')?.addEventListener('click',()=>this.open('categories'));this.root.querySelector('[data-mo-search]').onclick=()=>{this.open('results');this.search.setQuery('',0)};
 }
 open(screen){this.close(false);this.screen=screen;const dialog=document.createElement('dialog');dialog.className='mo-dialog'+(screen==='help'?' mo-help-dialog':'');this.dialog=dialog;dialog.addEventListener('cancel',event=>{event.preventDefault();this.close()});dialog.addEventListener('close',()=>{if(this.dialog===dialog)this.close()});enableDialogLightDismiss(dialog,()=>this.close());document.body.append(dialog);dialog.showModal();if(screen==='results')this.renderResults();else if(screen==='categories')this.renderCategories();else{dialog.innerHTML=`<section class="mo-help">${this.heading(this.m('help'),true)}<p>${e(this.m('helpText'))}</p></section>`;dialog.querySelector('[data-mo-close]').onclick=()=>this.close()}}
 close(render=true){const dialog=this.dialog;this.dialog=null;this.closeSelector();if(this.screen==='results')this.search.cancel();this.screen=null;if(dialog?.open)dialog.close();dialog?.remove();if(render&&!this.disposed)this.render()}
 back(){if(this.menu){this.closeSelector();return true}if(!this.dialog)return false;this.close();return true}
 renderCategories(){if(this.disposed||this.screen!=='categories')return;const m=this.m,o=this.options,d=this.dialog;d.innerHTML=`<section class="mo-sheet">${this.searchHeader(m('categoryTitle'),`<div class="mo-category-search"><input type="search" data-mo-category-query aria-label="${e(m('searchCategories'))}" placeholder="${e(m('searchCategories'))}" value="${e(this.categoryQuery??'')}"></div>`,this.categoryQuery)}<div class="mo-category-list"><label class="mo-row"><strong>${e(m('all'))}</strong><input data-mo-all type="checkbox" role="switch" ${o.categoryMode==='all'?'checked':''}></label>${this.categories.map(row=>`<label class="mo-row"><span>${e(row.label)}</span><input type="checkbox" role="switch" data-mo-category="${e(row.id)}" ${o.categoryIds.includes(row.id)?'checked':''}></label>`).join('')}<label class="mo-row"><span>${e(m('uncategorized'))}</span><input type="checkbox" role="switch" data-mo-uncategorized ${o.includeUncategorized?'checked':''}></label><label class="mo-row"><span>${e(m('filter'))}</span>${this.select('data-mo-mode',[['include',m('include')],['exclude',m('exclude')]],o.categoryMode==='exclude'?'exclude':'include')}</label>${this.metadataPending?`<p role="status">${e(m('loading'))}</p>`:''}${this.metadataError?`<p role="alert">${e(this.metadataError)}</p>${this.button(e(this.conflict?'Reload latest':m('retry')),'data-mo-metadata-retry class="mo-primary"')}`:''}</div></section>`;
 const filterCategories=()=>{const query=(this.categoryQuery??'').trim().toLocaleLowerCase();for(const input of d.querySelectorAll('[data-mo-category]'))input.closest('label').hidden=!input.closest('label').textContent.toLocaleLowerCase().includes(query)};filterCategories();d.querySelector('[data-mo-category-query]').oninput=event=>{this.categoryQuery=event.target.value;filterCategories()};d.querySelector('[data-mo-close]').onclick=()=>this.close();d.querySelector('[data-mo-metadata-retry]')?.addEventListener('click',()=>this.metadata());d.onchange=event=>{const node=event.target;if(node.matches('[data-mo-category-query]'))return;if(node.matches('[data-mo-all]'))o.categoryMode=node.checked?'all':'include';else{if(o.categoryMode==='all')o.categoryMode='include';if(node.matches('[data-mo-category]'))o.categoryIds=[...d.querySelectorAll('[data-mo-category]:checked')].map(n=>n.dataset.moCategory);if(node.matches('[data-mo-uncategorized]'))o.includeUncategorized=node.checked;if(node.matches('[data-mo-mode]'))o.categoryMode=node.value}this.update();d.querySelector('[data-mo-all]').checked=o.categoryMode==='all';d.querySelector('[data-mo-mode]').value=o.categoryMode==='exclude'?'exclude':'include';};
 }
 format(value){return Number.isFinite(value)?value.toLocaleString(this.language,{maximumFractionDigits:2,useGrouping:false}):'—'}
 renderResults(){if(this.disposed||this.screen!=='results')return;const m=this.m,s=this.search.state,n=this.nutrients.find(n=>n.id===this.options.nutrient),d=this.dialog,scroll=d.scrollTop;
 d.innerHTML=`<section class="mo-sheet"><div class="mo-result-heading">${this.heading(m('results'),true)}<div class="mo-result-title"><strong>${e(nutrientDisplayName(n,this.language))}</strong>${Number.isFinite(this.targets?.[n?.id])?`<p>${e(m('target'))} - ${e(this.format(this.targets[n.id]))} ${e(n.unit)}</p>`:''}</div></div><div class="mo-results"><table><thead><tr><th>${e(m('rank'))}</th><th>${e(m('description'))}</th><th>/100G</th><th>/KCAL</th></tr></thead><tbody>${s.items.map((item,index)=>`<tr><td>${index+1}</td><td><span class="mo-food-name">${e(item.name)}</span>${this.options.basis==='portion'?`<small>${e(item.portionLabel)} · ${e(this.format(item.value))} ${e(n.unit)}</small>`:''}</td><td>${e(this.format(item.density.per100g))}${item.density.per100g===null?'':' '+e(n.unit)}</td><td>${e(this.format(item.density.perKcal))}</td></tr>`).join('')}</tbody></table>${['idle','loading','loading-more'].includes(s.status)?`<p role="status">${e(m('loading'))}</p>`:s.status.includes('error')?`<p role="alert">${e(s.error)}</p>${this.button(e(this.conflict?'Reload latest':m('retry')),'data-mo-retry class="mo-primary"')}`:!s.items.length?`<p>${e(m('empty'))}</p>`:''}${s.status==='ready'&&s.nextOffset!==null?this.button(e(m('more')),'data-mo-more class="mo-primary"'):''}</div></section>`;
 d.querySelector('[data-mo-close]').onclick=()=>this.close();d.querySelector('[data-mo-more]')?.addEventListener('click',()=>this.search.next());d.querySelector('[data-mo-retry]')?.addEventListener('click',()=>this.search.retry());d.scrollTop=scroll;
 }
 dispose(){this.disposed=true;this.abort.abort();this.search.cancel();this.close(false)}
}
