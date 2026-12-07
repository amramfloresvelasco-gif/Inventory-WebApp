/** Read-only projection of SPIRITS COGS: vendor prices, product links, BOMs, and recipes. */
function invCorpReadCogs_(){
 const book=SpreadsheetApp.openById(INV_SPIRITS_ID);
 const required={
  BMDV4Vendors:'VendorID VendorName Status',BMDV4VendorMaterials:'VendorID Category MaterialID MaterialName Price',
  COGSPurchasingDetails:'MaterialKey Vendor',COGSUnitCosts:'SourceType SourceID UOM CostPerUOM',COGSGlobalCosts:'CostKey Cost',
  Products:'ProductID BrandID SizeML UnitsPerCase WSFinishedGoodsID SubtypeID',
  Releases:'ProductID WSMasterID ReleaseType',BrandReleaseTypes:'BrandReleaseTypeID BrandID ReleaseTypeName SizeML UnitsPerCase Status',
  SubtypeBOM:'BrandReleaseTypeID RawMaterialId QuantityPerCase UOM',
  SubtypeRecipeAssignments:'BrandReleaseTypeID RecipeID',LiquidRecipes:'RecipeID RecipeName Status',
  LiquidRecipeGroups:'RecipeID GroupID QuantityPer100WG Method',
  LiquidRecipeMembers:'RecipeID GroupID InternalSpiritType SortOrder',
  LiquidRecipeIngredients:'RecipeID RawMaterialId QuantityPer100WG UOM'
 };
 return Object.fromEntries(Object.entries(required).map(([name,columns])=>{
  const s=book.getSheetByName(name),n=s?.getLastRow()||0,w=s?.getLastColumn()||0;
  if(n<1||n>20000||w<1||w>100)throw Error('SPIRITS COGS source is unavailable: '+name+'.');
  const data=s.getRange(1,1,n,w).getValues(),head=data.shift().map(x=>String(x).trim());
  const fields=columns.split(' ').map(k=>{
   if(head.filter(h=>h===k).length!==1)throw Error('Unexpected SPIRITS COGS column: '+name+' / '+k+'.');
   return [k,head.indexOf(k)];
  });
  return [name,data.filter(row=>row.some(v=>v!==''&&v!=null)).map(row=>Object.fromEntries(fields.map(([k,i])=>[k,row[i]])))];
 }));
}

function invCorpCogs_(src){
 const str=v=>String(v??'').trim(),norm=v=>str(v).replace(/\s+/g,' ').toUpperCase();
 const numeric=v=>v!==''&&v!=null&&Number.isFinite(Number(v))&&Number(v)>=0?Number(v):null;
 const unit=v=>({EA:'EACH',LB:'POUNDS',LBS:'POUNDS',POUND:'POUNDS',GAL:'GALLONS',GALLON:'GALLONS'}[norm(v)]||norm(v));
 const choose=values=>{
  if(!values.length||values.some(x=>x==null))return null;
  return values.every(x=>Math.abs(x-values[0])<1e-9)?values[0]:null;
 };
 const by=(rows,fn)=>{const m=new Map();for(const r of rows){const k=fn(r);if(!m.has(k))m.set(k,[]);m.get(k).push(r);}return m;};
 const first=(m,k)=>{const list=m.get(k)||[];return list.length===1?list[0]:null;};
 const vendors=new Map(src.BMDV4Vendors.filter(v=>norm(v.Status)==='ACTIVE').map(v=>[str(v.VendorID),norm(v.VendorName)]));
 const choices=by(src.COGSPurchasingDetails,r=>norm(r.MaterialKey));
 const prices=src.BMDV4VendorMaterials.filter(v=>vendors.has(str(v.VendorID))&&numeric(v.Price)!==null);
 const materialPrices=by(prices.filter(v=>!norm(v.Category).includes('BULK')),v=>str(v.MaterialID));
 const bulkPrices=prices.filter(v=>norm(v.Category).includes('BULK'));
 const exact=by(src.COGSGlobalCosts,r=>norm(r.CostKey));
 const stored=by(src.COGSUnitCosts,r=>[norm(r.SourceType),norm(r.SourceID),unit(r.UOM)].join('|'));
 const costFor=(links,keys)=>{
  const key=keys.find(k=>(choices.get(norm(k))||[]).some(x=>str(x.Vendor)));
  const requested=key?first(choices,norm(key)):null;
  if(key&&!requested)return {value:null,configured:true};
  const matched=requested?links.filter(r=>vendors.get(str(r.VendorID))===norm(requested.Vendor)):links;
  return {value:matched.length===1?numeric(matched[0].Price):null,configured:!!key||links.length>0};
 };
 function material(id,uom,packaging=false){
  const root='MATERIAL|'+id,u=unit(uom);
  const saved=costFor(materialPrices.get(str(id))||[],packaging?[root,root+'|EACH',root+'|EA']:[root+'|'+norm(uom),root+'|'+u,root]);
  return saved.configured?saved.value:numeric(first(exact,norm(root+'|'+u))?.Cost);
 }
 function directBulk(name,measure){
  const k='BULKSOURCE|'+encodeURIComponent(name)+'|'+norm(measure);
  const links=bulkPrices.filter(r=>[r.MaterialID,r.MaterialName].some(v=>norm(v).replace(/\s+\((?:PG|WG|GALLONS?)\)$/,'')===norm(name)));
  const saved=costFor(links,[k]);
  if(saved.configured)return saved.value;
  return numeric(first(stored,'BULK|'+norm(name)+'|'+unit(measure))?.CostPerUOM);
 }
 const recipes=src.LiquidRecipes.filter(r=>norm(r.Status)==='ACTIVE');
 const recipesByName=by(recipes,r=>norm(r.RecipeName)),recipesById=by(recipes,r=>str(r.RecipeID));
 const groups=by(src.LiquidRecipeGroups,r=>str(r.RecipeID));
 const ingredients=by(src.LiquidRecipeIngredients,r=>str(r.RecipeID));
 const members=by(src.LiquidRecipeMembers,r=>JSON.stringify([str(r.RecipeID),str(r.GroupID)]));
 const subtypeRecipe=by(src.SubtypeRecipeAssignments,r=>str(r.BrandReleaseTypeID));
 const bom=by(src.SubtypeBOM,r=>str(r.BrandReleaseTypeID));
 const subtypes=src.BrandReleaseTypes.filter(r=>norm(r.Status)==='ACTIVE');
 const subtypeById=by(subtypes,r=>str(r.BrandReleaseTypeID));
 const subtypeByName=by(subtypes,r=>JSON.stringify([str(r.BrandID),norm(r.ReleaseTypeName)]));
 const productById=by(src.Products,r=>str(r.ProductID));
 const productByWs=by(src.Products,r=>str(r.WSFinishedGoodsID));
 const releasesByWs=by(src.Releases,r=>str(r.WSMasterID));
 const proof=n=>{const v=Number(norm(n).match(/(?:^|[ (])(\d+(?:\.\d+)?)\s*(?:PF|PROOF)(?:[ )]|$)/)?.[1]);return v>0&&v<=200?v:null;};
 const subs=(g)=>(members.get(JSON.stringify([str(g.RecipeID),str(g.GroupID)]))||[]).slice()
  .sort((a,b)=>Number(a.SortOrder)-Number(b.SortOrder)).map(r=>str(r.InternalSpiritType)).filter(Boolean);
 const costCandidates=new Map();
 for(const recipe of recipes){
  const rid=str(recipe.RecipeID);
  for(const group of groups.get(rid)||[]){
   const options=subs(group),base=options.at(-1);
   if(!base)continue;
   for(const option of options){
    // An output with a recipe of its own must be priced from that recipe instead.
    if(norm(option)===norm(base)||recipesByName.has(norm(option)))continue;
    if(!costCandidates.has(norm(option)))costCandidates.set(norm(option),new Set());
    costCandidates.get(norm(option)).add(base);
   }
  }
 }
 const tankMemo=new Map();
 function costRecipe(rid,resolve){
  const bulk=groups.get(rid)||[],additions=ingredients.get(rid)||[];
  if(!bulk.length&&!additions.length)return null;
  let total=0;
  for(const g of bulk){
   const base=subs(g).at(-1),n=numeric(g.QuantityPer100WG),u=unit(g.Method);
   if(!base||n===null||!['PG','WG','GALLONS'].includes(u))return null;
   if(n===0)continue;
   const p=resolve(base,u);
   if(p===null||!Number.isFinite(p))return null;
   total+=n*p;
  }
  for(const i of additions){
   const n=numeric(i.QuantityPer100WG);if(n===null)return null;if(n===0)continue;
   const p=material(i.RawMaterialId,i.UOM);
   if(p===null)return null;
   total+=n*p;
  }
  return total;
 }
 function tankCost(name,chain=new Set()){
  const key=norm(name);
  if(chain.has(key))return null;
  if(tankMemo.has(key))return tankMemo.get(key);
  const next=new Set([...chain,key]),named=recipesByName.get(key)||[];
  let cost=null;
  if(named.length===1){
   const pg=proof(name);
   const total=pg?costRecipe(str(named[0].RecipeID),(base,u)=>{
    // A recipe is allowed to select its own liquid only if it has an exact unit price.
    if(norm(base)===key)return directBulk(base,u);
    const p=tankCost(base,next);
    return p===null?null:u==='PG'?p:proof(base)?p*proof(base)/100:null;
   }):null;
   if(total!==null)cost=total/pg;
  }else if(!named.length){
   const sources=[...(costCandidates.get(key)||[])];
   cost=sources.length?choose(sources.map(s=>tankCost(s,next))):directBulk(name,'PG');
  }
  if(cost!==null||!chain.size)tankMemo.set(key,cost);
  return cost;
 }
 function finished(wsId){
  const candidates=new Map();
  for(const p of productByWs.get(str(wsId))||[])candidates.set(str(p.ProductID),p);
  const releases=releasesByWs.get(str(wsId))||[];
  for(const r of releases){
   const p=first(productById,str(r.ProductID));
   if(p)candidates.set(str(p.ProductID),p);
  }
  if(candidates.size!==1)return null;
  const p=[...candidates.values()][0];
  const fallback=[...new Set(releases.filter(r=>str(r.ProductID)===str(p.ProductID)).map(r=>norm(r.ReleaseType)))];
  const sub=first(subtypeById,str(p.SubtypeID))||(!str(p.SubtypeID)&&fallback.length===1?first(subtypeByName,JSON.stringify([str(p.BrandID),fallback[0]])):null);
  const sid=str(sub?.BrandReleaseTypeID),rid=str(first(subtypeRecipe,sid)?.RecipeID);
  const wg=Number(sub?.SizeML)*Number(sub?.UnitsPerCase)/1000/3.785411784;
  if(!sid||!rid||!first(recipesById,rid)||!(wg>0)||Number(p.UnitsPerCase)!==Number(sub.UnitsPerCase)||Number(p.SizeML)!==Number(sub.SizeML))return null;
  const recipeCost=costRecipe(rid,(base,u)=>directBulk(base,u));
  const lines=bom.get(sid)||[];
  if(recipeCost===null||!lines.length)return null;
  let dry=0;
  for(const row of lines){
   const n=numeric(row.QuantityPerCase);if(n===null)return null;if(n===0)continue;
   const rate=material(row.RawMaterialId,row.UOM,true);if(rate===null)return null;
   dry+=n*rate;
  }
  return recipeCost*wg/100*1.02+dry; // Same liquid loss allowance as SPIRITS COGS; no tax/labor/freight.
 }
 return {material,tankCost,finished};
}
