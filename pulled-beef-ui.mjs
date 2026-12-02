import {PULLED_ID,POT_ID,SAUCES,SALADS,EVIDENCE,CHIPS_ADD,EXTRA_CHEESE,mealComponents,quoteMeal,normaliseMealOptions,mealDisclosure} from "./pulled-beef.mjs";
import {getGroupId,getItemDisplayName,priceToPence,isDrinkCustomisable} from "./menu-data.mjs";
import {escapeMarkup as esc,allergenDisclosure,renderBeefServingFigure} from "./public-content.mjs";
const gbp=p=>"£"+(p/100).toFixed(2);
const label=(k,name)=>esc(name)+(k==="chilli"?" · Heat 4":"")+(EVIDENCE[k]?.contains.length?' <small class="meal-allergen-tag">'+esc(EVIDENCE[k].contains.join(", "))+"</small>":"");
export function coldDrinks(groups,getPrice){
 return groups.filter(g=>getGroupId(g)==="soft-drinks").flatMap(g=>g.items).filter(i=>!i.sourceId&&i.orderable!==false&&i.active!==false&&!i.deal&&!isDrinkCustomisable(i)&&priceToPence(getPrice(i))>0);
}
function radio(id,key,value,text,checked,disabled=false){
 return '<label class="meal-option"><input type="radio" name="'+esc(id+"-"+key)+'" data-meal-key="'+key+'" value="'+value+'" '+(checked?'checked':'')+(disabled?' disabled':'')+'><span>'+text+'</span></label>';
}
function checks(key,entries){
 return Object.entries(entries).map(([k,n])=>'<label class="meal-option"><input type="checkbox" data-meal-list="'+key+'" value="'+k+'"><span>'+label(k,n)+'</span></label>').join("");
}
function field(title,content){return '<fieldset class="meal-field"><legend>'+title+'</legend>'+content+'</fieldset>';}
function potFields(price){if(!(price>0))return '<p class="meal-unavailable">Extra sauce pots currently unavailable.</p>';return '<details class="meal-pot-box"><summary>Extra sauce pots · '+gbp(price)+' each</summary>'+Object.entries(SAUCES).map(([k,n])=>'<label class="meal-pot-row"><span>'+label(k,n)+'</span><select aria-label="'+esc(n+" pots")+'" data-meal-pot="'+k+'">'+[0,1,2,3].map(n=>'<option value="'+n+'">'+n+'</option>').join("")+'</select></label>').join("")+'<small>Up to 3 pots per flavour, maximum 10 per item.</small></details>';}
function drinkFields(groups,getPrice){const items=coldDrinks(groups,getPrice);return field("Soft drinks",'<label class="meal-drink-label">Optional, charged at the current menu price<select data-meal-drink><option value="">No drink</option>'+items.map(i=>'<option value="'+esc(i.id)+'">'+esc(getItemDisplayName(i))+' · '+esc(getPrice(i))+'</option>').join("")+'</select></label><div data-meal-drink-info></div>');}
function summary(m){return '<strong>Known ingredient allergens</strong><p>'+esc(m.contains.join(", ")||"None identified in the supplied ingredients; not verified allergen-free.")+'</p><strong>Supplier may contain</strong><p>'+esc(m.mayContain.join(", ")||"No precautionary statement recorded for these selections.")+'</p><small>Supplier verification is incomplete. Kitchen cross-contact is possible. <a href="tel:07423772364">Call 07423 772364</a> before paying; confirm at collection.</small>'; }
const availability=(groups,getPrice)=>mealComponents(groups,item=>priceToPence(getPrice(item)));
const fold=(title,body)=>'<details class="meal-fold"><summary>'+title+'</summary>'+body+'</details>';
export function renderPulledCard(item,g,i,groups,getPrice){
 const id=item.id,base=priceToPence(getPrice(item));
 const stock=availability(groups,getPrice);
 let fields="";
 if(id===PULLED_ID){
  fields+=field("Choose your serving",radio(id,"serving","solo","On its own · "+gbp(base),true)+radio(id,"serving","chips","With chips · "+(stock.chipsAvailable?gbp(base+CHIPS_ADD):"Sold out"),false,!stock.chipsAvailable));
  fields+=fold("Cheese &amp; caramelised onions",field("Cheese",radio(id,"cheese","regular","Regular cheese",true)+radio(id,"cheese","none","No cheese",false)+radio(id,"cheese","extra","Extra cheese · +"+gbp(EXTRA_CHEESE),false))+field("Caramelised onions",radio(id,"onion","yes","Included",true)+radio(id,"onion","no","No onions",false)));
  fields+=fold("Sauces &amp; fresh salad · included",field("Sauce inside the bun",checks("sauces",SAUCES))+field("Salad",checks("salad",SALADS)));
 }
 if(id===POT_ID)fields+=field("Choose your sauce",'<select data-meal-key="sauce" aria-label="Sauce flavour" required><option value="">Choose a flavour</option>'+Object.entries(SAUCES).map(([k,n])=>'<option value="'+k+'">'+esc(n)+(k==="chilli"?" · Heat 4":"")+'</option>').join("")+'</select>');
 else fields+=potFields(stock.potPrice);
 if(id===PULLED_ID)fields+=fold("Fancy a cold drink?",drinkFields(groups,getPrice));
 const initial=id===POT_ID?"Choose your sauce to see the known allergens.":summary(normaliseMealOptions(id));
 const unavailable=item.orderable===false||item.active===false||base<=0;
 return '<article class="menu-product-card pulled-builder" data-group="'+g+'" data-item="'+i+'" data-product-id="'+esc(id)+'">'+(id===PULLED_ID?renderBeefServingFigure(item,"meal-serving-media"):item.image?'<img class="menu-product-image" src="'+esc(item.image)+'" alt="'+esc(getItemDisplayName(item))+'" loading="lazy">':'')+'<div class="menu-product-body"><div class="meal-heading"><span class="item-badge">'+(id===PULLED_ID?"NEW":"SIDES")+'</span><h4 class="menu-item-name">'+esc(getItemDisplayName(item))+'</h4><p>'+esc(item.description||"")+'</p></div>'+fields+'<div class="meal-allergens" data-meal-allergens aria-live="polite">'+initial+'</div>'+mealDisclosure(id,esc)+'<div class="menu-product-footer"><span><small>Your selection</small><br><span class="price" aria-live="polite" data-meal-total>'+gbp(base)+'</span></span><button type="button" class="button primary pulled-add" '+(unavailable||id===POT_ID?'disabled':'')+'>'+(unavailable?"Sold out":"Add to basket")+'</button></div></div></article>';
}
export function readPulledCard(card,item,groups,getPrice){
 const options={};
 for(const el of card.querySelectorAll("[data-meal-key]"))if(el.type!=="radio"||el.checked)options[el.dataset.mealKey]=el.value;
 for(const key of ["sauces","salad"])if(card.querySelector('[data-meal-list="'+key+'"]'))options[key]=[...card.querySelectorAll('[data-meal-list="'+key+'"]:checked')].map(x=>x.value).join("|");
 if(card.querySelector("[data-meal-pot]"))options.pots=[...card.querySelectorAll("[data-meal-pot]")].filter(x=>Number(x.value)>0).map(x=>x.dataset.mealPot+":"+x.value).join("|");
 const meal=quoteMeal(item.id,options,priceToPence(getPrice(item)),availability(groups,getPrice));
 const drinkId=card.querySelector("[data-meal-drink]")?.value;
 const drink=drinkId?coldDrinks(groups,getPrice).find(i=>i.id===drinkId):null;
 if(drinkId&&!drink)throw Error("This drink is currently unavailable.");
 return {meal,drink,total:meal.unitPrice+(drink?priceToPence(getPrice(drink)):0)};
}
export function refreshPulledCard(card,item,groups,getPrice){
 const button=card.querySelector(".pulled-add"),notice=card.querySelector("[data-meal-allergens]"),info=card.querySelector("[data-meal-drink-info]");
 try{
  const {meal,drink,total}=readPulledCard(card,item,groups,getPrice);
  card.querySelector("[data-meal-total]").textContent=gbp(total);
  notice.innerHTML=summary(meal);
  if(info)info.innerHTML=drink?allergenDisclosure(drink):"";
  button.disabled=item.orderable===false||item.active===false||priceToPence(getPrice(item))<=0;
 }catch(e){button.disabled=true;notice.textContent=e.message;card.querySelector("[data-meal-total]").textContent=gbp(priceToPence(getPrice(item)));if(info)info.textContent="";}
}
