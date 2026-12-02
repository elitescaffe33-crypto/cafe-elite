// Shared, authoritative prices and selections. Draft ingredient evidence: 30 Nov 2026.
export const PULLED_ID="pulled-beef", CHIPS_ID="side-chips", POT_ID="side-sauce-pot";
export const CHIPS_ADD=150, EXTRA_CHEESE=50, POT_PRICE=50;
export const SAUCES=Object.freeze({chilli:"Very Hot Chilli Sauce",garlic:"Garlic Mayonnaise",bbq:"BBQ Sauce",ketchup:"Ketchup",mayo:"Mayonnaise"});
export const SALADS=Object.freeze({tomato:"Tomato",lettuce:"Lettuce",cucumber:"Cucumber",gherkins:"Gherkins"});
const keys=Object.freeze({[PULLED_ID]:["serving","cheese","onion","sauces","salad","pots"],[CHIPS_ID]:["pots"],[POT_ID]:["sauce"]});
export const isPulledMeal=id=>Object.hasOwn(keys,id);
export const mealOptionKeys=id=>keys[id]||[];
const W="WHEAT (GLUTEN)", B="BARLEY (GLUTEN)", M="MILK", E="EGG", S="SOYA", MU="MUSTARD", C="CELERY", SE="SESAME";
export const EVIDENCE=Object.freeze({
 bun:{name:"Kara MK4.5 Sliced Brioche Bun (F02404)",contains:[W,E,M],may:[SE,S],ingredients:"Wheat flour (wheat flour, calcium carbonate, niacin, iron, thiamin), water, egg (10%), sugar, unsalted butter (milk) (2%), rapeseed oil, egg white, yeast, salt, wheat gluten, palm oil, emulsifier (E472e), colour (carotenes), flavouring, flour treatment agent (E300)."},
 beef:{name:"Slow-cooked pulled beef",contains:[],ingredients:"Beef, water, sunflower oil, black pepper, oregano, bay leaves, allspice, fresh garlic, onion, Schwartz Garlic Granules, salt."},
 cheese:{name:"Kerrymaid Original Cheese Slices",contains:[M],ingredients:"Cheese (70%) (milk) (acidity regulator: citric acid), palm oil, emulsifying salt (trisodium citrate), natural cheese flavouring (milk), preservative (sorbic acid), colours (beta-carotene, paprika extract), anti-caking agent (sunflower lecithin)."},
 onion:{name:"Caramelised onions",contains:[],ingredients:"Onions, sunflower oil, sugar. Owner recipe."},
 chips:{name:"Chef's Menu Crispy Straight Cut Chips",contains:[],ingredients:"Potato (94%), sunflower oil, coating (1.5%) (potato starch, dextrin, salt, rice flour), salt. Fried in sunflower oil in a dedicated chips fryer. No other food is fried in this oil. The supplier oil label and wider kitchen handling review remain pending."},
 tomato:{name:"Tomato",contains:[],ingredients:"Fresh tomato."},lettuce:{name:"Lettuce",contains:[],ingredients:"Fresh lettuce."},cucumber:{name:"Cucumber",contains:[],ingredients:"Fresh cucumber."},
 gherkins:{name:"Gherkins",contains:[MU],ingredients:"Cucumbers, water, spirit vinegar, sugar, salt, mustard seeds, flavouring, firming agent (calcium chloride), colour (riboflavin)."},
 chilli:{name:SAUCES.chilli,contains:[],ingredients:"Water, chilli flakes (10%), acidity regulator (acetic acid), modified maize starch, cayenne pepper, rapeseed oil, salt, stabiliser (xanthan gum), preservative (potassium sorbate)."},
 garlic:{name:SAUCES.garlic,contains:[E,MU],ingredients:"Water, rapeseed oil, spirit vinegar, modified potato starch, garlic powder (3%), sugar, pasteurised egg yolk powder, salt, acidity regulator (acetic acid), preservative (potassium sorbate), stabiliser (xanthan gum), mustard flour."},
 bbq:{name:SAUCES.bbq,contains:[B,W,S],ingredients:"Water, sugar, tomato paste, spirit vinegar, glucose syrup, malt vinegar (barley), modified maize starch, soy sauce (water, salt, soya beans, wheat flour), colour (plain caramel), salt, smoked water, preservative (potassium sorbate), garlic powder, onion powder, paprika, nutmeg, stabiliser (xanthan gum)."},
 ketchup:{name:SAUCES.ketchup,contains:[C],ingredients:"Tomatoes (148g per 100g ketchup), spirit vinegar, sugar, salt, spice and herb extracts (contain celery), spice."},
 mayo:{name:SAUCES.mayo,contains:[E,MU],ingredients:"Rapeseed oil (67%), water, pasteurised egg yolk (5%), sugar, spirit vinegar, salt, stabiliser (xanthan gum), preservative (potassium sorbate), mustard extract, garlic concentrate."}
});
const fail=()=>{throw new Error("Please choose valid meal options.");};
function one(value,allowed,def){const v=value??def;if(!allowed.includes(v))fail();return v;}
function many(value,allowed){
 const v=value??"";if(typeof v!=="string")fail();
 const a=v===""?[]:v.split("|");
 if(new Set(a).size!==a.length||a.some(x=>!Object.hasOwn(allowed,x)))fail();
 return Object.keys(allowed).filter(x=>a.includes(x));
}
function pots(value){
 const v=value??"";if(typeof v!=="string")fail();
 const seen=new Map();
 if(v)for(const token of v.split("|")){
  const m=/^([a-z]+):([1-3])$/.exec(token);
  if(!m||!Object.hasOwn(SAUCES,m[1])||seen.has(m[1]))fail();
  seen.set(m[1],Number(m[2]));
 }
 if([...seen.values()].reduce((a,b)=>a+b,0)>10)fail();
 return Object.keys(SAUCES).filter(x=>seen.has(x)).map(x=>[x,seen.get(x)]);
}
export function normaliseMealOptions(id,input={},potPrice=POT_PRICE){
 if(!isPulledMeal(id))return null;
 if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).some(k=>!mealOptionKeys(id).includes(k)))fail();
 const options={},details=[],components=[];let extraPence=0;
 if(id===PULLED_ID){
  const serving=one(input.serving,["solo","chips"],"solo"),cheese=one(input.cheese,["regular","none","extra"],"regular"),onion=one(input.onion,["yes","no"],"yes");
  const sauces=many(input.sauces,SAUCES),salad=many(input.salad,SALADS);
  Object.assign(options,{serving,cheese,onion,sauces:sauces.join("|"),salad:salad.join("|")});
  components.push("bun","beef");
  if(serving==="chips"){components.push("chips");extraPence+=CHIPS_ADD;}
  if(cheese!=="none")components.push("cheese");
  if(cheese==="extra")extraPence+=EXTRA_CHEESE;
  if(onion==="yes")components.push("onion");
  components.push(...sauces,...salad);
  details.push(serving==="chips"?"With chips":"On its own",cheese==="none"?"No cheese":cheese==="extra"?"Extra cheese":"Cheese",onion==="yes"?"Caramelised onions":"No caramelised onions",sauces.length?"Sauce: "+sauces.map(x=>SAUCES[x]).join(", "):"No sauce",salad.length?"Salad: "+salad.map(x=>SALADS[x]).join(", "):"No salad");
 }
 if(id===CHIPS_ID)components.push("chips");
 if(id===POT_ID){
  const sauce=one(input.sauce,Object.keys(SAUCES),null);
  options.sauce=sauce;components.push(sauce);details.push(SAUCES[sauce]);
 }else{
  const p=pots(input.pots);options.pots=p.map(([k,n])=>k+":"+n).join("|");
  extraPence+=p.reduce((a,[,n])=>a+n*potPrice,0);
  if(p.length){components.push(...p.map(([k])=>k));details.push("Sauce pots: "+p.map(([k,n])=>n+" x "+SAUCES[k]).join(", "));}
 }
 const contains=[...new Set(components.flatMap(x=>EVIDENCE[x].contains))];
 const mayContain=[...new Set(components.flatMap(x=>EVIDENCE[x].may||[]))].sort();
 return {options,extraPence,details,contains,mayContain,components:[...new Set(components)]};
}
export function mealComponents(groups,priceOf) {
 const sides=groups.flatMap(g=>g.items).filter(i=>i.active!==false&&i.orderable!==false&&!i.sourceId);
 const price=id=>{const item=sides.find(i=>i.id===id);return item?priceOf(item):0;};
 return {chipsAvailable:price(CHIPS_ID)>0,potPrice:price(POT_ID)};
}
export function quoteMeal(id,raw,base,stock){
 const meal=normaliseMealOptions(id,raw,stock.potPrice);
 if(!Number.isSafeInteger(base)||base<=0)throw Error("This product is unavailable.");
 if(meal.options.serving==="chips"&&!stock.chipsAvailable)throw Error("Chips are currently unavailable.");
 if(meal.options.pots&&!(Number.isSafeInteger(stock.potPrice)&&stock.potPrice>0))throw Error("Sauce pots are currently unavailable.");
 return {...meal,unitPrice:base+meal.extraPence};
}
export function mealAllergenText(meal){
 return "Known ingredient allergens: "+(meal.contains.join(", ")||"none identified in the supplied ingredients; not verified allergen-free")+
 ". Supplier may contain: "+(meal.mayContain.join(", ")||"no statement recorded for this selection")+
 ". Supplier checks unfinished; kitchen cross-contact cannot be ruled out. Call 07423 772364 before paying and confirm at collection.";
}
export function mealDisclosure(id,escape){
 const ids=id===PULLED_ID?["bun","beef","cheese","onion","chips",...Object.keys(SALADS),...Object.keys(SAUCES)]:id===CHIPS_ID?["chips",...Object.keys(SAUCES)]:Object.keys(SAUCES);
 const entries=ids.map(k=>EVIDENCE[k]).map(x=>'<p><strong>'+escape(x.name)+':</strong> '+escape(x.ingredients)+(x.contains.length?' <strong>Contains: '+escape(x.contains.join(", "))+'.</strong>':'')+(x.may?.length?' <strong>Supplier may contain: '+escape(x.may.join(", "))+'.</strong>':'')+'</p>').join("");
 return '<details class="menu-product-ingredients allergen-info"><summary>Ingredients &amp; allergen information</summary><p>Supplier-component and owner recipe information; optional ingredients depend on your choices. Final spice/oil pack and kitchen cross-contact review pending. This is not an allergen-free declaration.</p>'+entries+'<p>If you have an allergy, <a href="tel:07423772364">call 07423 772364</a> before paying and confirm the information at collection.</p></details>';
}
