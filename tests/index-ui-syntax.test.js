const fs=require('fs'),assert=require('assert');
const html=fs.readFileSync('src/Index.html','utf8');
const script=html.match(/<script>([\s\S]*?)<\/script>/);
assert(script,'Inline script missing');
new Function(script[1]);
for(const id of ['loadExtendedSnapshots','extendedSnapshot','viewExtended','exportExtended','extendedResults','ownershipRows'])
 assert(html.includes('id="'+id+'"'),'Missing UI control: '+id);
const csv=script[1].match(/const csvCell=v=>([^;]+);/);
assert(csv,'CSV formatter missing');
const format=new Function('v','return '+csv[1]);
assert.strictEqual(format('=SUM(1,1)'),'"\t=SUM(1,1)"');
assert.strictEqual(format('a"b'),'"a""b"');
assert(script[1].includes("lines.join('\\r\\n')"),'CSV must use CRLF row delimiters');
assert(script[1].includes("el('extendedSnapshot').addEventListener('change'"),'Snapshot change must invalidate export');
assert(script[1].includes('extendedRows=null;extendedMeta=null'),'Report cache must clear before reloading');
console.log('Inventory UI syntax and CSV safety checks passed');

for(const id of ['myTeam','locationAction','locationStatus','qty'])
 assert(html.includes('id="'+id+'"'),'Missing count workflow control: '+id);
assert(!html.includes('id="userTeam"'),'Admin must not override counter team');
assert(!html.includes('id="userLocked"'),'Admin must not override counter team lock');
assert(script[1].includes("if(!/^[0-9]+$/.test(qtyText)"),'Client must reject blank or fractional quantities');
assert(script[1].includes("team:el('myTeam').value"),'Each count must submit the selected A/B side');
assert(script[1].includes("updateTeamControls();"),'Submission controls must restore availability');
assert(script[1].includes("el('myTeam').disabled=busy"),'Count selection must be frozen while a submission is in flight');
assert(script[1].includes("el('save').disabled=busy||!data.sessions.length"),'Save must stay disabled during pending RPC');
assert(script[1].includes("el('markEmpty').disabled=busy||!data.sessions.length"),'EMPTY must stay disabled during pending RPC');
assert(!html.includes('id="teamAction"'),'Count selection must not require locking');
console.log('Inventory counting UI guard checks passed');

for(const id of ['palletCount','partialCases','looseBottles','palletPreview'])
 assert(html.includes('id="'+id+'"'),'Missing pallet preview control: '+id);
assert(html.includes('Multi-pallet saving is not enabled yet.'),'Pallet preview must not imply live batch persistence');
console.log('Pallet preview UI controls passed');

assert(script[1].includes("if(palletCount!==1||partial!==0||bottles!==0)"),'Single-row Save must reject multi-child pallet preview');
console.log('Unsupported pallet batch Save guard passed');


// Stage 72: fail closed until a real Team A/B staging end-to-end approval.
assert(/<button\b(?=[^>]*\bid="savePalletFamily")(?=[^>]*\bdisabled\b)[^>]*>/.test(html),
  'Pallet family Save must remain disabled in the rendered UI');
assert(/id="savePalletFamily"[^>]*aria-disabled="true"/.test(html),
  'Pallet family Save must communicate its disabled state to assistive technology');
assert(!/\.apiInventorySavePalletFamily\s*\(/.test(script[1]),
  'Unapproved pallet-family RPC must not be called from the employee UI');
assert(!/function\s+apiInventorySavePalletFamily\s*\(/.test(
  fs.readFileSync('src/Code.gs','utf8')),
  'Unapproved public pallet-family RPC must not be exposed by Code.gs');
assert(html.includes('The separate Save count button records one count only.'),
  'Employee UI must distinguish single-count Save from pallet-family Save');
console.log('Stage 72: employee pallet-family Save remains gated; no public RPC exposed');

// Stage 72: preview validation must match server planner rules.
assert(script[1].includes('n>100||(n>0&&c===0)||(n===0&&c!==0)'),
 'Full pallet quantity and cases-per-pallet must be consistent');
assert(script[1].includes('!Number.isSafeInteger(totalCases)'),
 'Pallet preview must reject unsafe aggregate case counts');
assert(script[1].includes('totalCases===0&&bottles===0'),
 'Pallet preview must reject empty plans but allow loose-bottle-only plans');
console.log('Stage 72: pallet preview planner validation guards passed');

// Stage 78: read-only child breakdown must show the same child types as the planner.
assert(html.includes('id="palletPreviewDetails"'),'Detailed pallet preview container missing');
assert(script[1].includes("kind:'Full pallet '"),'Full pallets must be listed individually');
assert(script[1].includes("kind:'Partial pallet'"),'Partial pallet must have its own child');
assert(script[1].includes("kind:'Loose bottles'"),'Loose bottles must have their own child');
assert(script[1].includes("details.replaceChildren()"),'Invalid plans must clear stale child details');
assert(script[1].includes("item.textContent=child.kind"),'Child breakdown must use safe text rendering');
console.log('Stage 78: itemized read-only pallet preview guards passed');

// Stage 79: changing products or searching for an unknown barcode must not
// retain the previous finished-goods pallet breakdown.
assert(script[1].includes("if(!p){options('uom',[]);updatePalletPreview();return;}"),
 'Empty product search must refresh and clear stale pallet preview');
assert(/details\.replaceChildren\(\);\s*el\('palletPreview'\)\.textContent='';/.test(script[1]),
 'Every pallet preview refresh must clear old child rows and totals');
assert(/el\('palletPreviewPanel'\)\.hidden=!fg;\s*if\(!fg\)return;/.test(script[1]),
 'Non-FG product must hide cleared pallet preview');
console.log('Stage 79: stale pallet preview clearing guards passed');

// Exercise the real count-entry handlers without a browser, Apps Script, or database.
const entryScript=fs.readFileSync('src/InventoryEntry.html','utf8').match(/<script>([\s\S]*?)<\/script>/);
assert(entryScript,'Count-entry script missing');
const entryField=new Map();let focusedEntry=null;
const entryEl=id=>{
 if(!entryField.has(id))entryField.set(id,{
  value:({empty:'COUNT',pallets:'1',bottles:'0'})[id]||'',
  checked:false,style:{},dataset:{},events:{},addEventListener(name,fn){this.events[name]=fn;},
  setAttribute(){},children:[],replaceChildren(){this.children=[];this.value='';},add(){},
  append(node){this.children.push(node);},get firstElementChild(){return this.children[0];},focus(){focusedEntry=id;}
 });
 return entryField.get(id);
};
let elementNumber=0;
const countEntryDocument={getElementById:entryEl,querySelectorAll:()=>[],querySelector:()=>entryEl('quantitiesTab'),addEventListener(){},createElement:tag=>entryEl(tag+(++elementNumber))};
let onSuccess,sentRequest;
const entryRpc={
 withSuccessHandler(fn){onSuccess=fn;return this;},withFailureHandler(){return this;},
 apiInventoryEntryBootstrap(){onSuccess({sessions:[{id:'SESSION',name:'Test'}],products:[
  {id:'P-1',barcode:'Exact-123',name:'Glass Bottle 750 mL',category:'Packaging',uom:'EACH'},
  {id:'P-2',barcode:'',name:'Clear Bottle 1 L',category:'Packaging',uom:'EACH'},
  {id:'P-3',barcode:'FG-1',name:'Bottled Vodka',category:'Finished Good',uom:'CASE'},
  {id:'P-4',barcode:'CAP',name:'Cap',category:'Packaging',uom:'EACH'}
 ],locations:[
  {locationId:'LRA-C1-L1',barcode:'Scan-101',warehouse:'Lynnville',bay:'Bay 1'},
  {locationId:'Conflict-1',barcode:'Conflict-1',warehouse:'Lynnville',bay:'Bay 1'},
  {locationId:'conflict-1',barcode:'conflict-1',warehouse:'Lynnville',bay:'Bay 2'}
 ]});},
 apiInventoryEntrySubmit(request){sentRequest=request;}
};
new Function('document','Option','google','sessionStorage','globalThis','crypto',entryScript[1])(
 countEntryDocument,function(){},{script:{run:entryRpc}},{getItem:()=>null,setItem(){},removeItem(){}},
 {crypto:{randomUUID:()=> 'test-request-12345'}},{randomUUID:()=> 'test-request-12345'});
entryEl('team').value='A';
entryEl('team').events.change();
const lookupLocation=scan=>{entryEl('location').value=scan;entryEl('location').events.input();return entryEl('locationStatus').textContent;};
for(const scan of ['LRA-C1-L1','lra-c1-l1','LrA-c1-L1','  lra-c1-l1  ','sCaN-101']){
 assert.strictEqual(lookupLocation(scan),'Warehouse: Lynnville | Bay: Bay 1 | Location: LRA-C1-L1');
 assert.strictEqual(entryEl('product').disabled,false);
}
assert.match(lookupLocation('unknown'),/Unknown location/);
assert.strictEqual(entryEl('product').disabled,true);
assert.match(lookupLocation('CONFLICT-1'),/Ambiguous location/);
assert.strictEqual(entryEl('product').disabled,true);
entryEl('locationSelect').value='conflict-1';
entryEl('locationSelect').events.change();
assert.match(entryEl('locationStatus').textContent,/Bay 2 \| Location: conflict-1$/);
lookupLocation('lra-c1-l1');
const typeProduct=value=>{entryEl('product').value=value;entryEl('product').events.input();};
const suggestions=entryEl('productMatches');
typeProduct('Exact-123');
assert.strictEqual(suggestions.hidden,true,'Exact barcode has priority over name search');
assert.strictEqual(entryEl('quantitiesTab').disabled,false,'Exact scan resolves without clicking');
typeProduct('exact-123');
assert.strictEqual(entryEl('quantitiesTab').disabled,true,'Product barcode matching is still exact');
typeProduct('bOtTlE');
assert.strictEqual(suggestions.hidden,false);
assert.strictEqual(suggestions.children.length,3,'Case-insensitive substring search returns three product names');
assert.strictEqual(entryEl('quantitiesTab').disabled,true,'Typing does not select a product');
entryEl('product').events.keydown({key:'Enter',preventDefault(){}});
assert.strictEqual(entryEl('quantitiesTab').disabled,true,'Enter does not silently pick a name match');
typeProduct('bottle  clear');
assert.strictEqual(suggestions.children.length,1);
assert.strictEqual(suggestions.firstElementChild.textContent,'Clear Bottle 1 L');
suggestions.firstElementChild.events.click();
assert.strictEqual(focusedEntry,'casesPerPallet','Explicitly selecting a name focuses quantity');
assert.strictEqual(suggestions.hidden,true);
assert.strictEqual(entryEl('quantitiesTab').disabled,false);
typeProduct('not in catalog');
assert.strictEqual(entryEl('quantitiesTab').disabled,true,'Editing a selected name clears the old selection');
typeProduct('clear bottle');
suggestions.firstElementChild.events.click();
assert.strictEqual(entryEl('casesPerPallet').value,'','Quantity starts blank');
assert.strictEqual(entryEl('multipleFields').hidden,true);
entryEl('stay').events.click();
assert.strictEqual(sentRequest,undefined,'Blank count never submits');
const setQty=(id,value)=>{entryEl(id).value=value;entryEl(id).events.input();};
setQty('casesPerPallet','10');
entryEl('multiple').checked=true;entryEl('multiple').events.change();
assert.strictEqual(entryEl('multipleFields').hidden,false);
entryEl('casesPerPallet').events.keydown({key:'Enter',preventDefault(){}});
assert.strictEqual(focusedEntry,'pallets','Enter advances to multiplier without submitting');
assert.strictEqual(sentRequest,undefined);
setQty('pallets','5');setQty('partialQty','5');
assert.match(entryEl('preview').textContent,/Total quantity: 55/);
entryEl('multiple').checked=false;entryEl('multiple').events.change();
assert.strictEqual(entryEl('multipleFields').hidden,true);
assert.strictEqual(entryEl('partialQty').value,'');
assert.match(entryEl('preview').textContent,/Total quantity: 10/);
entryEl('multiple').checked=true;entryEl('multiple').events.change();
setQty('partialQty','-5');entryEl('stay').events.click();
assert.strictEqual(sentRequest,undefined,'An invalid partial never submits');
setQty('partialQty','5');entryEl('stay').events.click();
assert.strictEqual(sentRequest.quantity,10);
assert.strictEqual(sentRequest.pallets,5);
assert.strictEqual(sentRequest.partialQuantity,5);
assert.strictEqual(sentRequest.locationId,'LRA-C1-L1','Submit must use the original stored location ID');
assert.strictEqual(sentRequest.productId,'P-2','A product without a barcode submits its stable product ID');
assert.strictEqual(sentRequest.entryMethod,'Manual');
onSuccess({ok:true,elapsedMs:20});
assert.strictEqual(entryEl('casesPerPallet').value,'','Saving resets Quantity to blank');
assert.strictEqual(entryEl('partialQty').value,'','Saving clears partial for the next item');
console.log('Count-entry location casing and manual name-search guards passed');

const entryApi=fs.readFileSync('src/InventoryEntryApi.gs','utf8');
let savedEntry;
const adapter=new Function('invRequireAdmin_','apiInventoryBootstrap','invReference_','apiInventorySaveCount','invSavePalletFamilyPrivate_',
 entryApi+'\nreturn {bootstrap:apiInventoryEntryBootstrap,submit:apiInventoryEntrySubmit};')(
 ()=>{},()=>({locations:[],sessions:[],products:[{id:'P-2',barcode:'',name:'Clear Bottle'},{id:'P-5',barcode:'SCAN',name:'Label'}]}),
 ()=>({products:[{WSItemID:'P-2',ClassOfMaterial:'Packaging',DefaultUOM:'EACH'},{WSItemID:'F1',ClassOfMaterial:'Finished Good'}]}),
 row=>{savedEntry=row;return {ok:true};},row=>{savedEntry=row;return {ok:true};});
assert.strictEqual(adapter.bootstrap().products.length,2,'Active products without barcodes are included in name search');
const request={entryId:'test-request-12345',team:'A',mode:'COUNT',productId:'P-2',quantity:3,pallets:1,looseBottles:0,entryMethod:'Manual'};
adapter.submit(request);assert.strictEqual(savedEntry.entryMethod,'Manual');
adapter.submit({...request,productId:'F1'});assert.strictEqual(savedEntry.entryMethod,'Manual','Finished-good writer receives the manual entry method');
adapter.submit({...request,entryMethod:undefined});assert.strictEqual(savedEntry.entryMethod,'Barcode','Old pending scanner requests retain their original entry method');
assert.throws(()=>adapter.submit({...request,entryMethod:'other'}),/Invalid entry method/);
console.log('Product bootstrap and entry-method compatibility passed');

const splitRequest={...request,quantity:10,pallets:5,partialQuantity:5};
adapter.submit(splitRequest);
assert.strictEqual(savedEntry.quantity,55,'Packaging stores one combined count');
adapter.submit({...splitRequest,productId:'F1',looseBottles:2});
const planPallets=new Function(fs.readFileSync('src/PalletChildPlanner.gs','utf8')+'\nreturn invPlanPalletChildren_;')();
const plan=planPallets(savedEntry);
assert.strictEqual(plan.totalCases,55);
assert.deepStrictEqual(plan.children.map(row=>[row.quantity,row.kind]),[
 [10,'full-pallet'],[10,'full-pallet'],[10,'full-pallet'],[10,'full-pallet'],[10,'full-pallet'],[5,'partial-pallet'],[2,'loose-bottles']
]);
adapter.submit({...request,productId:'F1',quantity:0,looseBottles:2});
assert.strictEqual(planPallets(savedEntry).childCount,1,'Finished goods can still be entered as loose bottles only');
adapter.submit(request);
assert.strictEqual(savedEntry.quantity,3,'Older pending requests still default to zero partial');
for(const partialQuantity of [-1,1.5,'5',Number.MAX_SAFE_INTEGER])assert.throws(()=>adapter.submit({...splitRequest,partialQuantity}),/Invalid quantity/);
console.log('Blank quantity and partial-pallet submission scenarios passed');
