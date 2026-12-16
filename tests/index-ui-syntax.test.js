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
assert(script[1].includes("el('save').disabled=busy||!activeSession()"),'Save must stay disabled during pending RPC');
assert(script[1].includes("el('markEmpty').disabled=busy||!activeSession()"),'EMPTY must stay disabled during pending RPC');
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
const entryHtml=fs.readFileSync('src/InventoryEntry.html','utf8');
for(const [markup,counts,admin] of [[entryHtml,'navCounts','backAdmin'],[html,'openCountEntry','navAdmin']]){
 const sidebar=markup.match(/<nav class="inv-sidebar"[^>]*>(.*?)<\/nav>/s)[1];
 assert.deepStrictEqual([...sidebar.matchAll(/id="([^"]+)"/g)].map(m=>m[1]),[counts,'navMap',admin,'navDiscrepancies','navReports','navTools']);
}
assert(entryHtml.indexOf('id="entryTopTabs"')<entryHtml.indexOf('id="navMyEntriesTop"'));
assert(entryHtml.indexOf('id="saveStatus"')<entryHtml.indexOf('id="navMyEntries"'));
assert.match(entryHtml,/<main id="countView">[\s\S]*id="myEntriesView"[\s\S]*<\/main>/);
const entryScript=entryHtml.match(/<script>([\s\S]*?)<\/script>/);
assert(entryScript,'Count-entry script missing');
const entryField=new Map();let focusedEntry=null;
const entryEl=id=>{
 if(!entryField.has(id))entryField.set(id,{
  value:'',
  id,hidden:['myEntriesView','navMyEntriesTop','openVoiceEntry'].includes(id),classList:{add(){}},checked:false,style:{},dataset:{},events:{},open:false,showModal(){this.open=true;},close(){this.open=false;},addEventListener(name,fn){this.events[name]=fn;},dispatchEvent(event){this.events[event.type]?.({target:this});if(event.bubbles)countEntryEvents[event.type]?.({target:this});},
  prepend(node){this.children.unshift(node);},click(){this.events.click?.();},setAttribute(name,value){(this.attributes??={})[name]=String(value);},getAttribute(name){return this.attributes?.[name]??null;},removeAttribute(){},children:[],replaceChildren(...nodes){this.children=nodes;this.value='';},add(){},
  append(node){this.children.push(node);},get firstElementChild(){return this.children[0];},focus(){focusedEntry=id;},blur(){if(focusedEntry===id)focusedEntry=null;}
 });
 return entryField.get(id);
};
let elementNumber=0;
const countEntryEvents={};
const countEntryDocument={getElementById:entryEl,querySelectorAll:selector=>selector==='[data-count-tab]'?[Object.assign(entryEl('productTab'),{dataset:{countTab:'2'}}),Object.assign(entryEl('quantitiesTab'),{dataset:{countTab:'3'}})]:selector==='[data-count-panel]'?[Object.assign(entryEl('productPanel'),{dataset:{countPanel:'2'}})]:[],querySelector:()=>entryEl('quantitiesTab'),addEventListener(name,fn){countEntryEvents[name]=fn;},createElement:tag=>entryEl(tag+(++elementNumber))};
let lastHistoryQuery;
let testVoiceEnabled=false;
let onSuccess,onFailure,sentRequest,savedPending,restorePending=null,facetLoads=0,writes=0,persistedDrafts=0,myEntryReads=0;
const entryRpc={
 withSuccessHandler(fn){onSuccess=fn;return this;},withFailureHandler(fn){onFailure=fn;return this;},
 apiInventoryBuildInfo(){onSuccess({commit:'abcd1234',builtAt:'2026-12-03T14:56:00.000Z'});},
 apiInventoryEntryBootstrap(){onSuccess({voiceEntryEnabled:testVoiceEnabled,sessions:[{id:'SESSION',name:'Test'}],products:[
  {id:'P-1',barcode:'Exact-123',name:'Glass Bottle 750 mL',category:'Packaging',uom:'EACH'},
  {id:'P-2',barcode:'',name:'Clear Bottle 1 L',category:'Packaging',uom:'EACH'},
  {id:'P-3',barcode:'FG-1',name:'Bottled Vodka',category:'Finished Good',uom:'CASE'},
  {id:'P-4',barcode:'CAP',name:'Cap',category:'Packaging',uom:'EACH'},
  {id:'P-9',barcode:'FG-9',name:'Rye',category:'Finished Good',uom:'CASE'},
  {id:'164965',barcode:'PACK1',name:'Kraft Carton Lid',category:'Packaging',uom:'EACH'},
  {id:'165421',barcode:'PACK2',name:'Pallet Wrap',category:'Packaging',uom:'EACH'},
  {id:'132970',barcode:'BLU12',name:'Pickers Blueberry Vodka 750mL/12pk',category:'Finished Good',uom:'CASE'},
  {id:'132971',barcode:'BLU6',name:'Pickers Blueberry Vodka 750mL/6pk',category:'Finished Good',uom:'CASE'}
 ],locations:[
  {locationId:'LRA-C1-L1',barcode:'Scan-101',warehouse:'Lynnville',bay:'Bay 1'},
  {locationId:'LRA-C1-L2',barcode:'LRA-C1-L2',warehouse:'Lynnville',bay:'Bay 1'},
  {locationId:'LRA-C2-L1',barcode:'LRA-C2-L1',warehouse:'Lynnville',bay:'Bay 1'},
  {locationId:'PRB-C6-L1',barcode:'PRB-C6-L1',warehouse:'Pulaski',bay:'Bay 1'},
  {locationId:'PRA-C5-L4',barcode:'PRA-C5-L4',warehouse:'Pulaski',bay:'Bay 1'},
  {locationId:'PRA-C10-L10',barcode:'PRA-C10-L10',warehouse:'Pulaski',bay:'Bay 1'},
  {locationId:'STAGING-01',barcode:'STAGING-01',warehouse:'Pulaski',bay:'Bay 1'},
  {locationId:'Conflict-1',barcode:'Conflict-1',warehouse:'Lynnville',bay:'Bay 1'},
  {locationId:'conflict-1',barcode:'conflict-1',warehouse:'Lynnville',bay:'Bay 2'},
  {locationId:'NRA-C1-L1',barcode:'NRA-C1-L1',warehouse:'Nashville',bay:'Bay 1'},
  {locationId:'ONLY-01',barcode:'ONLY-01',warehouse:'Other Warehouse',bay:'Only Bay'}
 ]});},
 apiInventoryEntryFinishedGoodFilters(){facetLoads++;onSuccess([{id:'P-3',brand:'Pickers',subtype:'Vodka 750 mL',flavor:'Blood Orange',size:'750 mL'},{id:'P-9',brand:'Other Brand',subtype:'Rye',flavor:'',size:'100 mL'}]);},
 apiInventoryEntrySubmit(request){writes++;sentRequest=request;},
 apiInventoryEntryCorrectLine(input){assert.strictEqual(input.action,'EDIT_QTY');assert.strictEqual(input.target,'ENTRY-TEST-01');assert.strictEqual(input.revision,1);assert.strictEqual(input.quantity,95);assert.strictEqual(input.reason,'Recounted');onSuccess({ok:true});},
 apiInventoryEntryMyEntries(input){lastHistoryQuery=input;myEntryReads++;assert.strictEqual(input.sessionId,'SESSION');onSuccess({rows:[{location:'LRA-C1-L1',item:'Test Product',team:'A',stamp:Date.UTC(2026,11,3,21),materialClass:'Finished Good',cases:100,bottles:null,notes:'My count',entryId:'ENTRY-TEST-01',quantity:100,otherUnit:'Case',kind:'Full pallet',revision:1,canEdit:true,canVoid:true,parentId:'MULTIPLE-PALLETS',batchSize:12}],nextOffset:null});}
};
const openedScanners=[];
let blockPopup=false;
const scannerWindow={scrollTo(){},location:{origin:'https://n-test-script.googleusercontent.com'},
 open(url){if(blockPopup)return null;const item={url:new URL(url),closed:false,posts:[],postMessage(msg){this.posts.push(msg);},close(){this.closed=true;}};openedScanners.push(item);return item;}};
const makeEntryUi=new Function('document','Option','google','sessionStorage','globalThis','crypto','window','setInterval','clearInterval',entryScript[1]+'\nreturn {acceptCameraCode,cameraScanMatch,inventoryScanMessageMatches,onInventoryScanMessage,countFitForViewport,entryQtyText};');
let nextFixtureId=0;
const loadEntryUi=()=>makeEntryUi(
 countEntryDocument,function(){},{script:{run:entryRpc}},{getItem:()=>restorePending,setItem(key,value){persistedDrafts++;savedPending=value;},removeItem(){savedPending=null;}},
 {crypto:{randomUUID:()=> 'test-request-'+(++nextFixtureId)}},{randomUUID:()=> 'test-request-'+(++nextFixtureId)},scannerWindow,()=>1,()=>{});
const cameraUi=loadEntryUi();
assert.equal(cameraUi.entryQtyText({other:2500,otherUnit:'Each'}),'2500 Each');
assert.equal(cameraUi.entryQtyText({bottles:1}),'1 loose bottle');
assert.equal(cameraUi.entryQtyText({cases:1,bottles:2}),'1 case + 2 loose bottles');
assert.equal(cameraUi.entryQtyText({other:0,otherUnit:'Each'}),'0 Each');
assert.equal(cameraUi.entryQtyText({}),'','Declarations do not show a fabricated quantity');

assert.match(entryHtml,/id="openVoiceEntry"[^>]* hidden disabled/);
assert.equal(entryEl('openVoiceEntry').hidden,true,'Production voice entry is hidden');
assert(entryHtml.indexOf('id="product"')<entryHtml.indexOf('id="filterPackaging"'));
assert.strictEqual(entryEl('invBuild').textContent,'Version abcd1234');
assert.match(entryEl('invBuild').title,/2026-12-03T14:56:00/);
assert.strictEqual(entryEl('countWorkspace').dataset.team,undefined,'No color before choosing a team');
for(const [id,label] of [['teamPickA','Team A'],['teamPickB','Team B'],['locationEmptyPick','Empty'],['locationNoCountPick','No Count'],['filterPackagingPick','Packaging'],['filterFinishedGoodsPick','Finished Goods']]){
 assert(entryHtml.includes('id="'+id+'" type="button"'),id+' must be a real button');
 assert.match(entryHtml,new RegExp('id="'+id+'"[^>]*>'+label+'</button>'));
 assert.equal(entryEl(id).attributes['aria-pressed'],'false');
}
for(const team of ['B','A']){
 entryEl('teamPick'+team).events.click();
 assert.strictEqual(entryEl('team').value,team);
 assert.strictEqual(entryEl('countWorkspace').dataset.team,team);
 assert.equal(entryEl('teamPick'+team).attributes['aria-pressed'],'true');
 assert.equal(entryEl('teamPick'+(team==='A'?'B':'A')).attributes['aria-pressed'],'false');
}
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
entryEl('manualLocation').checked=true;entryEl('manualLocation').events.change();
const manualButton=(field,name)=>entryEl(field+'Choices').children.find(b=>b.textContent===name);
assert.match(entryHtml,/<select id="warehouse" hidden/);
assert.match(entryHtml,/<select id="bay" hidden/);
for(const id of ['rack','column','locationSelect']){
 assert(entryHtml.includes('id="'+id+'Choices" class="manual-choices" role="group"'));
 assert.match(entryHtml,new RegExp('<select id="'+id+'" hidden disabled'));
}
manualButton('warehouse','Other Warehouse').events.click();
assert.equal(manualButton('warehouse','Other Warehouse').attributes['aria-pressed'],'true');
assert.strictEqual(entryEl('bay').value,'Only Bay');
assert.equal(manualButton('bay','Only Bay').attributes['aria-pressed'],'true');
assert.strictEqual(entryEl('locationSelect').value,'ONLY-01');
assert.match(entryEl('locationStatus').textContent,/Other Warehouse.*Only Bay.*ONLY-01/);
manualButton('warehouse','Lynnville').events.click();
assert.equal(entryEl('bay').value,'','A warehouse change clears the previous bay');
assert.equal(entryEl('locationSelect').value,'','A warehouse change clears the previous location');
assert.deepEqual(entryEl('bayChoices').children.map(b=>b.textContent),['Bay 1','Bay 2']);
manualButton('bay','Bay 2').events.click();
assert.equal(entryEl('locationSelect').value,'conflict-1');
assert.equal(manualButton('bay','Bay 2').attributes['aria-pressed'],'true');
assert.equal(manualButton('locationSelect','conflict-1').attributes['aria-pressed'],'true','Non-rack locations stay selectable');
manualButton('bay','Bay 1').events.click();
manualButton('rack','LRA').events.click();
assert.deepEqual(entryEl('columnChoices').children.map(b=>b.textContent),['Column 1','Column 2']);
assert.equal(entryEl('location').value,'','Require a column when multiple exist');
manualButton('column','Column 1').events.click();
assert.equal(entryEl('location').value,'','Require a level when multiple exist');
assert.deepEqual(entryEl('locationSelectChoices').children.map(b=>b.textContent),['Level 1','Level 2']);
manualButton('locationSelect','Level 2').events.click();
assert.match(entryEl('locationStatus').textContent,/Location: LRA-C1-L2$/);
manualButton('column','Column 2').events.click();
assert.equal(manualButton('locationSelect','Level 1').attributes['aria-pressed'],'true','A sole level auto-selects');
assert.match(entryEl('locationStatus').textContent,/Location: LRA-C2-L1$/);
manualButton('warehouse','Pulaski').events.click();
assert.equal(manualButton('bay','Bay 1').attributes['aria-pressed'],'true','A sole bay auto-selects');
assert.equal(entryEl('location').value,'','A new warehouse must not retain the old rack or level');
manualButton('rack','PRA').events.click();
assert.deepEqual(entryEl('columnChoices').children.map(b=>b.textContent),['Column 5','Column 10']);
manualButton('column','Column 5').events.click();
assert.match(entryEl('locationStatus').textContent,/Location: PRA-C5-L4$/);
manualButton('rack','PRB').events.click();
assert.equal(manualButton('column','Column 6').attributes['aria-pressed'],'true','A sole column auto-selects');
assert.match(entryEl('locationStatus').textContent,/Location: PRB-C6-L1$/);
manualButton('rack','Other locations').events.click();
assert.equal(entryEl('columnStep').hidden,true);
assert.match(entryEl('locationStatus').textContent,/Location: STAGING-01$/);
manualButton('warehouse','Nashville').events.click();
assert.equal(manualButton('rack','NRA').attributes['aria-pressed'],'true','A sole rack auto-selects');
assert.equal(manualButton('column','Column 1').attributes['aria-pressed'],'true');
assert.equal(manualButton('locationSelect','Level 1').attributes['aria-pressed'],'true');
lookupLocation('lra-c1-l1');
assert.equal(manualButton('locationSelect','Level 1').attributes['aria-pressed'],'true','Scanning restores the matching rack, column and level');
assert.equal(manualButton('bay','Bay 1').attributes['aria-pressed'],'true','Barcode selection updates the manual buttons');
assert.equal(manualButton('bay','Bay 2').attributes['aria-pressed'],'false');
assert.strictEqual(entryEl('locationEmpty').checked,false);
assert.strictEqual(entryEl('locationNoCount').checked,false);
const typeProduct=value=>{entryEl('product').value=value;entryEl('product').events.input();};
const suggestions=entryEl('productMatches');
typeProduct('Exact-123');
assert.strictEqual(suggestions.hidden,true,'Exact barcode has priority over name search');
assert.strictEqual(entryEl('quantitiesTab').disabled,false,'Exact scan resolves without clicking');
assert.strictEqual(entryEl('quantityProductName').textContent,'Glass Bottle 750 mL','Quantities shows the item name, not its barcode');
assert.strictEqual(entryEl('quantityProductName').hidden,false);
typeProduct('exact-123');
assert.strictEqual(entryEl('quantitiesTab').disabled,true,'Product barcode matching is still exact');
typeProduct('bOtTlE');
assert.strictEqual(suggestions.hidden,false);
assert.strictEqual(suggestions.children.length,3,'Case-insensitive substring search returns three product names');
assert.strictEqual(entryEl('quantitiesTab').disabled,true,'Typing does not select a product');
entryEl('product').events.keydown({key:'Enter',preventDefault(){}});
assert.strictEqual(entryEl('quantitiesTab').disabled,true,'Enter does not silently pick a name match');
assert.strictEqual(facetLoads,0,'Ordinary scan and search do not read SPIRITS filters');
const changeValue=(id,value)=>{entryEl(id).value=value;entryEl(id).events.change();};
const tickFilter=(id,checked)=>{
 if(entryEl(id).checked!==checked)entryEl(id+'Pick').events.click();
 assert.equal(entryEl(id).checked,checked);
 assert.equal(entryEl(id+'Pick').attributes['aria-pressed'],String(checked));
};
tickFilter('filterPackaging',true);
assert.strictEqual(suggestions.children.length,2,'Packaging filters name matches');
tickFilter('filterFinishedGoods',true);
assert.strictEqual(entryEl('filterPackaging').checked,false);
assert.equal(entryEl('filterPackagingPick').attributes['aria-pressed'],'false');
assert.strictEqual(facetLoads,1);
assert.strictEqual(entryEl('fgFilters').hidden,false);
assert.strictEqual(entryEl('filterBrand').value,'','Multiple options stay unselected');
changeValue('filterBrand','Pickers');
assert.strictEqual(entryEl('filterSubtype').value,'Vodka 750 mL');
assert.strictEqual(entryEl('filterFlavor').value,'Blood Orange');
assert.strictEqual(entryEl('filterSize').value,'750 mL');
assert.strictEqual(suggestions.children.length,1);
assert.strictEqual(suggestions.firstElementChild.textContent,'Bottled Vodka');
typeProduct('Exact-123');
assert.strictEqual(entryEl('quantitiesTab').disabled,false,'An exact barcode bypasses search filters');
typeProduct('FG-1');
assert.strictEqual(entryEl('bottles').value,'','Loose bottles start blank');
tickFilter('filterFinishedGoods',false);
assert.strictEqual(entryEl('fgFilters').hidden,true);
typeProduct('bottle  clear');
assert.strictEqual(suggestions.children.length,1);
assert.strictEqual(suggestions.firstElementChild.textContent,'Clear Bottle 1 L');
const firstTapTarget=suggestions.firstElementChild;
countEntryEvents.change({target:entryEl('product')});
assert.strictEqual(suggestions.firstElementChild,firstTapTarget,'Blur/change cannot remove the pressed product row');
countEntryEvents.change({target:entryEl('notes')});
assert.strictEqual(suggestions.firstElementChild,firstTapTarget,'An identical refresh preserves the actual button');
firstTapTarget.events.click();
assert.strictEqual(focusedEntry,'casesPerPallet','A single selection focuses quantity');
assert.strictEqual(entryEl('quantityProductName').textContent,'Clear Bottle 1 L');
assert.strictEqual(suggestions.hidden,true);
assert.strictEqual(entryEl('quantitiesTab').disabled,false);
typeProduct('not in catalog');
assert.strictEqual(entryEl('quantitiesTab').disabled,true,'Editing a selected name clears the old selection');
assert.strictEqual(entryEl('quantityProductName').hidden,true);
assert.strictEqual(entryEl('quantityProductName').textContent,'','An unresolved search cannot show the prior item');
typeProduct('clear bottle');
suggestions.firstElementChild.events.click();
assert.strictEqual(entryEl('casesPerPallet').value,'','Quantity starts blank');
assert.strictEqual(entryEl('multipleFields').hidden,true);
entryEl('submitCount').events.click();
assert.strictEqual(sentRequest,undefined,'Blank count never submits');
const setQty=(id,value)=>{entryEl(id).value=value;entryEl(id).dispatchEvent(new Event('input',{bubbles:true}));};
assert.match(entryHtml,/<button id="multipleToggle"[^>]*>Multiplier<\/button>/);
assert.equal(entryEl('partialQty').disabled,true);
assert.equal(entryEl('looseFields').hidden,true,'Packaging does not offer loose bottles');
assert.match(entryHtml,/<div class="quantity-actions">\s*<button id="submitCount"/);
assert.match(entryHtml,/<details id="quantityNotes"[^>]*><summary>Notes \(optional\)<\/summary>/);
assert.equal(entryEl('casesPerPallet').enterKeyHint,'done');
entryEl('casesPerPallet').focus();
entryEl('casesPerPallet').events.keydown({key:'Enter',preventDefault(){}});
assert.equal(focusedEntry,null,'Done dismisses the keypad without opening review');
assert.equal(entryEl('reviewDialog').open,false);
setQty('casesPerPallet','10');
assert.equal(entryEl('quantityMainTotal').textContent,'10 EACH');
assert.equal(entryEl('productPanel').hidden,true,'Typing quantities must not reopen the Product panel');
entryEl('multipleToggle').events.click();
assert.equal(entryEl('multipleToggle').attributes['aria-pressed'],'true');
assert.equal(entryEl('pallets').value,'','Multiplier opens blank');
assert.equal(entryEl('submitCount').disabled,true,'Enabled multiplier requires explicit input');
assert.equal(entryEl('partialQty').disabled,false);
assert.strictEqual(entryEl('multipleFields').hidden,false);
entryEl('casesPerPallet').events.keydown({key:'Enter',preventDefault(){}});
assert.strictEqual(focusedEntry,'pallets','Enter advances to multiplier without submitting');
assert.equal(entryEl('pallets').enterKeyHint,'next');
entryEl('pallets').events.keydown({key:'Enter',preventDefault(){}});
assert.equal(focusedEntry,'partialQty');
assert.equal(entryEl('partialQty').enterKeyHint,'done');
entryEl('partialQty').events.keydown({key:'Enter',preventDefault(){}});
assert.equal(focusedEntry,null,'The last field skips optional Notes');
assert.equal(entryEl('reviewDialog').open,false);
assert.strictEqual(sentRequest,undefined);
setQty('pallets','5');setQty('partialQty','5');
assert.equal(entryEl('quantityMainTotal').textContent,'55 EACH');
entryEl('submitCount').events.click();
assert.strictEqual(entryEl('reviewDialog').open,true);
assert.equal(entryEl('reviewDialog').dataset.team,'A');
assert.equal(entryEl('preview').textContent,'Location: LRA-C1-L1\nProduct: Clear Bottle 1 L\nTotal quantity: 55 EACH');
assert.strictEqual(entryEl('reviewChange').hidden,false);
assert.strictEqual(entryEl('reviewStay').hidden,false);
assert.strictEqual(writes,0);assert.strictEqual(persistedDrafts,0);
entryEl('reviewEdit').events.click();
assert.strictEqual(entryEl('reviewDialog').open,false);
assert.strictEqual(entryEl('partialQty').value,'5','Going back keeps the fields editable');
entryEl('multipleToggle').events.click();
assert.strictEqual(entryEl('multipleFields').hidden,true);
assert.strictEqual(entryEl('partialQty').value,'');
assert.strictEqual(entryEl('partialQty').disabled,true);
assert.equal(entryEl('quantityMainTotal').textContent,'10 EACH');
entryEl('submitCount').events.click();
assert.match(entryEl('preview').textContent,/Total quantity: 10/);
entryEl('reviewEdit').events.click();
entryEl('multiple').checked=true;entryEl('multiple').events.change();
assert.equal(entryEl('pallets').value,'','Reopening Multiplier never reuses the old value');
setQty('pallets','5');
setQty('partialQty','-5');entryEl('submitCount').events.click();
assert.strictEqual(sentRequest,undefined,'An invalid partial never submits');
setQty('partialQty','5');entryEl('submitCount').events.click();
assert.strictEqual(writes,0);
entryEl('reviewStay').events.click();
assert.strictEqual(writes,1);assert.equal(JSON.parse(savedPending).request.entryId,sentRequest.entryId);
assert.strictEqual(sentRequest.quantity,10);
assert.strictEqual(sentRequest.pallets,5);
assert.strictEqual(sentRequest.partialQuantity,5);
assert.strictEqual(sentRequest.locationId,'LRA-C1-L1','Submit must use the original stored location ID');
assert.strictEqual(sentRequest.productId,'P-2','A product without a barcode submits its stable product ID');
assert.strictEqual(sentRequest.entryMethod,'Manual');
const originalRequest=sentRequest;
onFailure(new Error('Unknown outcome'));
entryEl('retryPending').events.click();
assert.strictEqual(entryEl('reviewChange').hidden,true);
assert.strictEqual(entryEl('pendingEdit').hidden,true);
assert.strictEqual(writes,1,'Retry also needs explicit confirmation');
entryEl('reviewRetry').events.click();
assert.strictEqual(writes,2);
assert.strictEqual(sentRequest,originalRequest,'Retries reuse the exact request');
assert.equal(JSON.parse(savedPending).request.entryId,originalRequest.entryId);
onSuccess({ok:true,elapsedMs:20});
assert.strictEqual(entryEl('casesPerPallet').value,'','Saving resets Quantity to blank');
assert.equal(entryEl('pallets').value,'','Saving resets Multiplier to blank');
assert.strictEqual(entryEl('partialQty').value,'','Saving clears partial for the next item');
const toggleCondition=(id,checked)=>{
 if(entryEl(id).checked!==checked)entryEl(id+'Pick').events.click();
 assert.equal(entryEl(id).checked,checked);
 assert.equal(entryEl(id+'Pick').attributes['aria-pressed'],String(checked));
};
toggleCondition('locationEmpty',true);
toggleCondition('locationNoCount',true);
assert.strictEqual(entryEl('locationEmpty').checked,false,'Checking No Count unchecks Empty');
toggleCondition('locationEmpty',true);
assert.strictEqual(entryEl('locationNoCount').checked,false,'Checking Empty unchecks No Count');
toggleCondition('locationEmpty',false);
assert.strictEqual(entryEl('productPanel').hidden,false,'Clearing the last checkbox restores product entry');
assert.strictEqual(entryEl('conditionAction').hidden,true);
for(const [condition,label,id] of [['EMPTY','Empty','locationEmpty'],['NO_COUNT','No Count','locationNoCount']]){
 typeProduct('Exact-123');setQty('casesPerPallet','9');entryEl('notes').value='unsaved draft';
 toggleCondition(id,true);
 assert.strictEqual(entryEl('product').value,'','Switching condition clears the unsaved product');
 assert.strictEqual(entryEl('casesPerPallet').value,'');
 assert.strictEqual(entryEl('notes').value,'');
 assert.strictEqual(entryEl('productPanel').hidden,true);
 assert.strictEqual(entryEl('product').disabled,true);
 assert.strictEqual(entryEl('quantitiesTab').disabled,true);
 assert.strictEqual(entryEl('submitCount').disabled,true);
 assert.strictEqual(entryEl('conditionAction').hidden,false);
 assert.strictEqual(entryEl('conditionChange').disabled,false);
 const before=writes;
 entryEl('conditionChange').events.click();
 assert.strictEqual(entryEl('reviewStay').hidden,true);
 assert(entryEl('preview').textContent.includes(label));
 assert.strictEqual(writes,before);
 entryEl('reviewChange').events.click();
 assert.strictEqual(writes,before+1);
 assert.strictEqual(sentRequest.mode,condition);
 assert.strictEqual(sentRequest.productId,'');
 assert.strictEqual(sentRequest.quantity,0);
 onSuccess({ok:true,elapsedMs:20});
 assert.strictEqual(entryEl('location').value,'');
 assert.strictEqual(entryEl('locationEmpty').checked,false);
 assert.strictEqual(entryEl('locationNoCount').checked,false);
 lookupLocation('lra-c1-l1');
}
assert.strictEqual(myEntryReads,0,'Opening Count Entry makes no history request');
const draftLocation=entryEl('location').value;
entryEl('navMyEntries').events.click();
assert.strictEqual(myEntryReads,1);
assert.strictEqual(entryEl('myEntriesView').hidden,false);
assert.strictEqual(focusedEntry,'navMyEntriesTop');
const activeRow=entryEl('myEntriesRows').firstElementChild;
assert.strictEqual(activeRow.dataset.team,'A');
assert.deepStrictEqual(activeRow.children.map(td=>td.dataset.field),['item','location','qty','actions']);
assert.deepStrictEqual(activeRow.children.slice(0,3).map(td=>td.textContent),['Test Product','LRA-C1-L1','100 cases']);
assert.strictEqual(activeRow.children[1].children.length,0,'Do not repeat Location on the card');
assert.strictEqual(activeRow.children[2].children[0].textContent,'Qty: ');
const actions=activeRow.children[3].firstElementChild;
assert.deepStrictEqual(actions.children.map(b=>b.textContent),['Edit qty','Delete line','View history']);
actions.children[0].events.click();
assert.strictEqual(entryEl('entryCorrection').open,true);
entryEl('entryCorrectionQty').value='95';entryEl('entryCorrectionReason').value='Recounted';
entryEl('entryCorrectionConfirm').events.click();
assert.strictEqual(entryEl('entryCorrection').open,false);
assert.strictEqual(entryEl('location').value,draftLocation);
assert.strictEqual(entryEl('entryForm').hidden,true);
assert.strictEqual(entryEl('navMyEntriesTop').hidden,false);
assert.strictEqual(entryEl('quantitiesTab').hidden,true);
entryEl('productTab').events.click();
assert.strictEqual(entryEl('myEntriesView').hidden,true);
assert.strictEqual(entryEl('entryForm').hidden,false);
assert.strictEqual(entryEl('quantitiesTab').hidden,false);
assert.strictEqual(myEntryReads,2,'Only a successful correction, not closing history, reloads it');
entryEl('navMyEntriesTop').events.click();
assert.strictEqual(myEntryReads,3,'Reopening shows fresh entries');
const beforeHistoryScans=writes,productDraft=entryEl('product').value;
entryEl('historyLocation').value='LRA';
entryEl('historyProduct').value='bottled vodka';
entryEl('historyCategory').value='finished good';entryEl('historyCategory').events.change();
entryEl('historyBrand').value='Pickers';entryEl('historyBrand').events.change();
entryEl('historyApply').events.click();
assert.strictEqual(lastHistoryQuery.filters.location,'LRA');
assert.strictEqual(lastHistoryQuery.filters.product,'bottled vodka');
assert.deepStrictEqual(lastHistoryQuery.filters.facetProductIds,['P-3']);
const sendHistoryScan=(popup,value)=>cameraUi.onInventoryScanMessage({
 origin:popup.url.origin,source:popup,data:{protocol:'bmd-inventory-live-scan-v1',
 nonce:new URLSearchParams(popup.url.hash.slice(1)).get('nonce'),type:'result',value}
});
entryEl('historyScanLocation').events.click();
assert.equal(openedScanners.length,0,'Unconfigured history scan never opens an external tab');
assert.match(entryEl('cameraScanStatus').textContent,/Use Photo scan/);
entryEl('cameraScanCancel').events.click();
entryEl('cameraScanDialog').dataset.liveScannerUrl='https://bmd-inventory-scan.pages.dev/';
entryEl('historyScanLocation').events.click();
const historyLocationPopup=openedScanners.at(-1);
sendHistoryScan(historyLocationPopup,'scan-101');
assert.strictEqual(historyLocationPopup.posts.at(-1).type,'accepted','History location is a one-shot scan');
assert.strictEqual(lastHistoryQuery.filters.location,'LRA-C1-L1');
assert.strictEqual(lastHistoryQuery.filters.locationExact,true);
entryEl('historyScanProduct').events.click();
const historyProductPopup=openedScanners.at(-1);
sendHistoryScan(historyProductPopup,'FG-1');
assert.strictEqual(historyProductPopup.posts.at(-1).type,'accepted');
assert.strictEqual(lastHistoryQuery.filters.productId,'P-3');
assert.strictEqual(entryEl('historyProduct').value,'Bottled Vodka');
assert.strictEqual(entryEl('product').value,productDraft);
assert.strictEqual(entryEl('location').value,draftLocation);
assert.strictEqual(writes,beforeHistoryScans);
entryEl('historyClear').events.click();
assert.deepStrictEqual(lastHistoryQuery.filters,{category:'',location:'',locationExact:false,product:'',productId:''});
openedScanners.length=0; // Keep the subsequent Counts-only scanner assertions independent.
entryEl('navCounts').events.click();
assert.strictEqual(entryEl('myEntriesView').hidden,true);
assert.strictEqual(entryEl('location').value,draftLocation);
assert.strictEqual(entryEl('scanLocation').disabled,false);
assert.strictEqual(entryEl('scanProduct').disabled,false);
assert.throws(()=>cameraUi.acceptCameraCode('location','invalid-location'),/active location/);
const writesBeforeCamera=writes;
cameraUi.acceptCameraCode('location','lra-c1-l1');
assert.strictEqual(entryEl('location').value,'LRA-C1-L1');
cameraUi.acceptCameraCode('product','P-3');
assert.strictEqual(entryEl('quantityProductName').textContent,'Bottled Vodka','Camera scan shows the matched catalog name');
assert.strictEqual(entryEl('category').value,'Finished Good');
assert.strictEqual(focusedEntry,'casesPerPallet');
assert.strictEqual(writes,writesBeforeCamera,'Camera scanning must not submit a count.');
assert.throws(()=>cameraUi.acceptCameraCode('product','unrecognized-product'),/active product/);
assert.strictEqual(entryEl('product').value,'P-3','Failed photo preserves draft selection.');
// Pilot defaults to the local photo path, including an invalid personal host.
for(const setting of ['', 'https://personal.github.io/','https://scan.bsbco.com.example.com/','https://bmd-inventory-scan.pages.dev.example.com/']){
 entryEl('cameraScanDialog').dataset.liveScannerUrl=setting;
 entryEl('scanLocation').events.click();
 assert.strictEqual(openedScanners.length,0);
 assert.match(entryEl('cameraScanStatus').textContent,/Use Photo scan/);
 assert.strictEqual(entryEl('cameraScanChoose').disabled,false);
 entryEl('cameraScanCancel').events.click();
}
entryEl('cameraScanDialog').dataset.liveScannerUrl='https://bmd-inventory-scan.pages.dev/';
const popupSource={},scanRequest={popup:popupSource,nonce:'nonce',origin:'https://bmd-inventory-scan.pages.dev'};
const validScanEvent={source:popupSource,origin:'https://bmd-inventory-scan.pages.dev',data:{protocol:'bmd-inventory-live-scan-v1',nonce:'nonce'}};
assert.strictEqual(cameraUi.inventoryScanMessageMatches(validScanEvent,scanRequest),true);
assert.strictEqual(cameraUi.inventoryScanMessageMatches({...validScanEvent,source:{}},scanRequest),false);
assert.strictEqual(cameraUi.inventoryScanMessageMatches({...validScanEvent,origin:'https://example.com'},scanRequest),false);
assert.strictEqual(cameraUi.inventoryScanMessageMatches({...validScanEvent,origin:'https://other-scanner.pages.dev'},scanRequest),false,'Reject other Pages projects, even on the allowed suffix');
assert.strictEqual(cameraUi.inventoryScanMessageMatches({...validScanEvent,data:{...validScanEvent.data,nonce:'other'}},scanRequest),false);
assert.strictEqual(openedScanners.length,0,'Manual and photo submit choices never auto-open a scanner');
const scannerEvent=(popup,type,value)=>cameraUi.onInventoryScanMessage({
 source:popup,origin:'https://bmd-inventory-scan.pages.dev',
 data:{protocol:'bmd-inventory-live-scan-v1',nonce:new URLSearchParams(popup.url.hash.slice(1)).get('nonce'),type,value}
});
const hashValue=(popup,key)=>new URLSearchParams(popup.url.hash.slice(1)).get(key);
const activePopup=()=>openedScanners.at(-1);
entryEl('scanLocation').events.click();
const locPopup=activePopup();
assert.equal(locPopup.url.origin,'https://bmd-inventory-scan.pages.dev');
scannerEvent(locPopup,'result','lra-c1-l1');
assert.deepStrictEqual(locPopup.posts.map(msg=>msg.type),['next-product']);
assert.strictEqual(locPopup.posts[0].location,'LRA-C1-L1');
assert.strictEqual(locPopup.closed,false);
scannerEvent(locPopup,'result','Exact-123');
assert.strictEqual(locPopup.posts.at(-1).type,'accepted');
assert.strictEqual(entryEl('cameraScanDialog').open,false);
assert.strictEqual(focusedEntry,'casesPerPallet');
setQty('casesPerPallet','3');entryEl('submitCount').events.click();
assert.strictEqual(writes,writesBeforeCamera,'Scan, then Submit, only opens review');
entryEl('reviewStay').events.click();
const nextItem=activePopup();
assert.strictEqual(hashValue(nextItem,'flow'),'wait');
assert.strictEqual(hashValue(nextItem,'target'),'product');
const acknowledgeFirst=onSuccess;
scannerEvent(nextItem,'ready');
assert.strictEqual(nextItem.posts[0].type,'start','Camera activates without waiting for save');
assert.strictEqual(nextItem.posts[0].location,'LRA-C1-L1');
scannerEvent(nextItem,'result','CAP');
assert.strictEqual(nextItem.posts.at(-1).type,'accepted');
setQty('casesPerPallet','4');
assert.equal(entryEl('product').value,'CAP');
assert.strictEqual(entryEl('submitCount').disabled,false,'A valid next count can be reviewed before the save finishes');
entryEl('submitCount').events.click();
assert.strictEqual(entryEl('reviewDialog').open,true);
assert.ok(!entryEl('reviewEdit').disabled);
assert.strictEqual(entryEl('reviewStay').disabled,true);
assert.strictEqual(entryEl('reviewChange').disabled,true);
assert.match(entryEl('reviewSaveStatus').textContent,/Saving the previous count/);
entryEl('reviewStay').events.click();entryEl('reviewChange').events.click();
assert.strictEqual(writes,writesBeforeCamera+1,'Even a direct handler call cannot start a second write');
acknowledgeFirst({ok:true,elapsedMs:21});
assert.strictEqual(entryEl('casesPerPallet').value,'4','Acknowledgment never resets the next draft');
assert.strictEqual(entryEl('reviewDialog').open,true,'Confirmation unlocks without reopening review');
assert.strictEqual(entryEl('reviewStay').disabled,false);
assert.strictEqual(entryEl('reviewChange').disabled,false);
assert.strictEqual(entryEl('reviewSaveStatus').hidden,true);
entryEl('reviewChange').events.click();
const nextLocation=activePopup();
assert.strictEqual(hashValue(nextLocation,'target'),'location');
const sameRequest=sentRequest,failSecond=onFailure;
scannerEvent(nextLocation,'ready');
assert.strictEqual(nextLocation.posts.at(-1).type,'start');
scannerEvent(nextLocation,'result','ONLY-01');scannerEvent(nextLocation,'result','CAP');
setQty('casesPerPallet','5');entryEl('submitCount').events.click();
failSecond(new Error('network'));
assert.strictEqual(entryEl('product').value,'CAP');
assert.strictEqual(entryEl('location').value,'ONLY-01');
assert.strictEqual(entryEl('reviewStay').disabled,true);
assert.strictEqual(entryEl('reviewChange').disabled,true);
assert.match(entryEl('reviewSaveStatus').textContent,/Review previous count/);
entryEl('reviewEdit').events.click();
assert.strictEqual(entryEl('submitCount').disabled,false);
assert.match(entryEl('pendingStatus').textContent,/not confirmed/);
assert.equal(JSON.parse(savedPending).next.quantities[0],'5');
entryEl('retryPending').events.click();
assert.match(entryEl('preview').textContent,/Location: LRA-C1-L1/);
assert.strictEqual(entryEl('pendingEdit').hidden,true);
entryEl('reviewEdit').events.click();
assert.strictEqual(entryEl('casesPerPallet').value,'5');
entryEl('retryPending').events.click();
entryEl('reviewRetry').events.click();
assert.strictEqual(activePopup(),nextLocation,'Retry does not reset or restart the next scanner');
assert.strictEqual(sentRequest,sameRequest);
onSuccess({ok:true,duplicate:true,elapsedMs:22});
assert.strictEqual(entryEl('location').value,'ONLY-01');
assert.strictEqual(entryEl('casesPerPallet').value,'5');
assert.strictEqual(entryEl('submitCount').disabled,false);
setQty('casesPerPallet','5');entryEl('submitCount').events.click();blockPopup=true;entryEl('reviewStay').events.click();
onSuccess({ok:true,elapsedMs:23});
assert.strictEqual(entryEl('scanNextRow').hidden,false);
assert.strictEqual(entryEl('scanNext').textContent,'Scan next item');
assert.strictEqual(entryEl('location').value,'ONLY-01');
// A confirmed pre-write rejection can be corrected separately from the next entry.
blockPopup=false;
typeProduct('Exact-123');setQty('casesPerPallet','2');
entryEl('submitCount').events.click();entryEl('reviewStay').events.click();
const firstWrite=sentRequest,rejectPrevious=onSuccess;
typeProduct('CAP');setQty('casesPerPallet','12');
rejectPrevious({ok:false,rejectedBeforeWrite:true,message:'Invalid quantity'});
entryEl('retryPending').events.click();
assert.strictEqual(entryEl('pendingEdit').hidden,false);
assert.strictEqual(entryEl('pendingQty').value,'2');
entryEl('pendingQty').value='7';entryEl('reviewRetry').events.click();
assert.notStrictEqual(sentRequest.entryId,firstWrite.entryId,'Only a definitive rejection permits a new submission ID');
assert.strictEqual(sentRequest.quantity,7);
assert.strictEqual(firstWrite.quantity,2);
assert.strictEqual(entryEl('casesPerPallet').value,'12');
onSuccess({ok:true,elapsedMs:14});
assert.strictEqual(entryEl('casesPerPallet').value,'12');
assert.strictEqual(entryEl('submitCount').disabled,false);
entryEl('teamPickB').events.click();
typeProduct('FG-1');setQty('casesPerPallet','50');
entryEl('multipleToggle').events.click();
setQty('pallets','20');setQty('partialQty','10');setQty('bottles','5');
assert.equal(entryEl('quantityMainTotal').textContent,'1010 cases');
assert.equal(entryEl('quantityBottlesTotal').textContent,'5 loose bottles');
assert.equal(entryEl('quantityBottlesTotal').hidden,false);
entryEl('notes').value='Kept in the saved record only';
const beforeGreenPreview=writes;
entryEl('submitCount').events.click();
assert.equal(entryEl('reviewDialog').dataset.team,'B');
assert.equal(entryEl('preview').textContent,'Location: ONLY-01\nProduct: Bottled Vodka\nTotal cases: 1010\nLoose bottles: 5');
assert.equal(writes,beforeGreenPreview,'Review does not write any rows');
entryEl('reviewEdit').events.click();
assert.equal(entryEl('notes').value,'Kept in the saved record only');
// Start-of-session scan: no team yet, but don't close or refocus Counts on location.
entryEl('team').value='';entryEl('team').events.change();
const beforeUnteamedScan=writes;focusedEntry=null;blockPopup=false;
entryEl('scanLocation').events.click();
const unteamed=activePopup();
scannerEvent(unteamed,'result','lra-c1-l1');
assert.equal(unteamed.posts.at(-1).type,'next-product');
assert.equal(unteamed.posts.at(-1).location,'LRA-C1-L1');
assert.equal(focusedEntry,null,'Location-to-item handoff does not refocus the Counts tab');
assert.equal(unteamed.closed,false);
scannerEvent(unteamed,'result','FG-1');
assert.equal(unteamed.posts.at(-1).type,'accepted');
assert.equal(entryEl('quantityProductName').textContent,'Bottled Vodka');
assert.match(entryEl('productStatus').textContent,/Choose a counting team/);
assert.equal(entryEl('quantitiesTab').disabled,true);
assert.equal(entryEl('submitCount').disabled,true);
assert.equal(writes,beforeUnteamedScan,'Scanning cannot save before or after team selection');
entryEl('teamPickA').events.click();
assert.equal(entryEl('quantitiesTab').disabled,false);
assert.equal(focusedEntry,'casesPerPallet');
assert.equal(writes,beforeUnteamedScan);
assert.equal(entryEl('openVoiceEntry').disabled,true,'Production voice stays off even with a team selected');
entryEl('openVoiceEntry').events.click();
assert.equal(entryEl('voiceDialog').open,false);
entryEl('voiceCommand').value='Location LRA-C1-L1, item 164965, 1 unit';
entryEl('voiceReview').events.click();
assert.equal(entryEl('reviewDialog').open,false,'A voice draft cannot bypass the off switch');
assert.equal(writes,beforeUnteamedScan);
testVoiceEnabled=true;
loadEntryUi();
entryEl('teamPickA').events.click();
assert.equal(entryEl('openVoiceEntry').hidden,false,'Separate testing project can opt in');
// Dictation only builds a reviewed draft, and never touches the write function on its own.
function voiceCommand(value){
 entryEl('openVoiceEntry').events.click();
 assert.equal(entryEl('voiceDialog').open,true);
 assert.equal(focusedEntry,'voiceCommand');
 entryEl('voiceCommand').value=value;
 entryEl('voiceReview').events.click();
}
const beforeVoice=writes;
voiceCommand('Location LRA C one L one, item 164965, 1,500 units, keep location.');
assert.equal(entryEl('reviewDialog').open,true);
assert.equal(entryEl('reviewDialog').dataset.voiceAction,'stay');
assert.equal(entryEl('preview').textContent,'Location: LRA-C1-L1\nProduct: Kraft Carton Lid\nTotal quantity: 1500 EACH');
assert.equal(writes,beforeVoice);
entryEl('reviewStay').events.click();
assert.equal(writes,beforeVoice+1);
assert.equal(sentRequest.productId,'164965');assert.equal(sentRequest.quantity,1500);assert.equal(sentRequest.locationId,'LRA-C1-L1');
assert.equal(sentRequest.entryMethod,'Manual');
onSuccess({ok:true,elapsedMs:20});
assert.equal(entryEl('location').value,'LRA-C1-L1');
voiceCommand('Item 165421, 1,000 units, change location');
assert.equal(entryEl('reviewDialog').dataset.voiceAction,'change');
assert.equal(entryEl('preview').textContent,'Location: LRA-C1-L1\nProduct: Pallet Wrap\nTotal quantity: 1000 EACH');
entryEl('reviewChange').events.click();
assert.equal(sentRequest.locationId,'LRA-C1-L1','Change location still saves to the current location');
assert.equal(entryEl('location').value,'','Change prepares the next location as the prior one saves');
onSuccess({ok:true,elapsedMs:21});
assert.equal(entryEl('location').value,'');
voiceCommand('Item 165421, 10 units, keep location');
assert.match(entryEl('voiceStatus').textContent,/location first/);entryEl('voiceCancel').events.click();
voiceCommand('Location LRA-C1-L1, Pickers Blueberry Vodka, ten cases and five loose bottles, keep location');
assert.equal(entryEl('reviewDialog').open,false);
assert.equal(entryEl('voiceProductChoices').children.length,2);
assert.equal(entryEl('location').value,'','Ambiguous product never changes the current location');
const choice=entryEl('voiceProductChoices').children.find(b=>b.textContent.includes('12pk'));
choice.events.click();
assert.equal(entryEl('preview').textContent,'Location: LRA-C1-L1\nProduct: Pickers Blueberry Vodka 750mL/12pk\nTotal cases: 10\nLoose bottles: 5');
assert.equal(writes,beforeVoice+2);
entryEl('reviewEdit').events.click();
voiceCommand('Pickers Blueberry Vodka 750 mL 12-pack, ten cases, keep location');
assert.equal(entryEl('reviewDialog').open,true);
assert.match(entryEl('preview').textContent,/750mL\/12pk/);entryEl('reviewEdit').events.click();
voiceCommand('Item one six four nine six five, fifteen hundred units, keep location');
assert.equal(entryEl('preview').textContent,'Location: LRA-C1-L1\nProduct: Kraft Carton Lid\nTotal quantity: 1500 EACH');
entryEl('reviewEdit').events.click();
for(const [input,error] of [
 ['Item 132970, 10 units, keep location',/cases or loose bottles/],
 ['Item 164965, 10 cases, keep location',/say units/],
 ['Item 164965, 1,2 units, keep location',/whole quantity/],
 ['Item 164965, 10.5 units, keep location',/whole quantity/],
 ['Item 164965, minus ten units, keep location',/whole quantity/],
 ['Location CONFLICT-1, item 164965, 10 units',/ambiguous/],
 ['Location WRONG-99, item 164965, 10 units',/Location not found/],
 ['Item 000000, 10 units',/Product not found/],
]){
 voiceCommand(input);assert.match(entryEl('voiceStatus').textContent,error);
 assert.equal(entryEl('reviewDialog').open,false);assert.equal(entryEl('location').value,'LRA-C1-L1');
 assert.equal(writes,beforeVoice+2);entryEl('voiceCancel').events.click();
}
console.log('Voice Entry: dictated IDs/names, stay/change, units, ambiguity, and required confirmation passed');
// Same-tab reload never changes a prior request's outcome, and restores its separate next draft.
restorePending=JSON.stringify({
 request:{sessionId:'SESSION',entryId:'reload-original-1',team:'A',locationId:'LRA-C1-L1',mode:'COUNT',
 productId:'P-1',quantity:4,pallets:1,looseBottles:0,notes:'Original notes'},change:true,editable:false,
 next:{session:'SESSION',team:'B',location:'ONLY-01',product:'CAP',productId:'P-4',method:'Barcode',
 quantities:['8','','',''],multiple:false,notes:'Next notes',mode:'COUNT'}
});
loadEntryUi();restorePending=null;
assert.equal(entryEl('location').value,'ONLY-01');
assert.equal(entryEl('quantityProductName').textContent,'Cap');
assert.equal(entryEl('casesPerPallet').value,'8');
assert.equal(entryEl('notes').value,'Next notes');
assert.equal(entryEl('submitCount').disabled,false);
entryEl('submitCount').events.click();
assert.equal(entryEl('reviewChange').disabled,true);
assert.equal(entryEl('reviewStay').disabled,true);
entryEl('reviewEdit').events.click();
entryEl('retryPending').events.click();
assert.match(entryEl('preview').textContent,/Original notes/);
entryEl('reviewRetry').events.click();
assert.equal(sentRequest.entryId,'reload-original-1');
onSuccess({ok:false,rejectedBeforeWrite:true,message:'Product was removed'});
entryEl('retryPending').events.click();
assert.equal(entryEl('pendingEdit').hidden,true,'A later rejection does not prove an earlier uncertain save never wrote');
entryEl('reviewRetry').events.click();
onSuccess({ok:true,duplicate:true,elapsedMs:16});
assert.equal(entryEl('casesPerPallet').value,'8');
assert.equal(entryEl('notes').value,'Next notes');
assert.equal(entryEl('submitCount').disabled,false);
console.log('Background save: scanner overlap, frozen retries, corrected rejection, and next-draft reload passed');

require('./camera-barcode.test.js');
require('./live-camera-scanner.test.js');
console.log('Count entry filters, no-write review, and location conditions passed');

const entryApi=fs.readFileSync('src/InventoryEntryApi.gs','utf8');
let savedEntry,voiceProperty=null;
let writesToAdapter=0;
const adapter=new Function('invRequireCounts_','invCountBootstrap_','invReference_','invSaveCount_','invSavePalletFamilyPrivate_','invSession_','PropertiesService',
 entryApi+'\nreturn {bootstrap:apiInventoryEntryBootstrap,submit:apiInventoryEntrySubmit};')(
 ()=>({role:'administrator'}),()=>({locations:[],sessions:[],products:[{id:'P-2',barcode:'',name:'Clear Bottle'},{id:'P-5',barcode:'SCAN',name:'Label'}]}),
 ()=>({products:[{WSItemID:'P-2',ClassOfMaterial:'Packaging',DefaultUOM:'EACH'},{WSItemID:'F1',ClassOfMaterial:'Finished Good'}]}),
 row=>{writesToAdapter++;savedEntry=row;return {ok:true};},row=>{writesToAdapter++;savedEntry=row;return {ok:true};},()=>({}),
 {getScriptProperties:()=>({getProperty:key=>{assert.equal(key,'INVENTORY_TEST_VOICE_ENTRY');return voiceProperty;}})});
for(const [value,enabled] of [[null,false],['false',false],['true',true]]){
 voiceProperty=value;assert.equal(adapter.bootstrap().voiceEntryEnabled,enabled);
}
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
const writerCalls=writesToAdapter;
assert.deepEqual(adapter.submit({...request,quantity:-1},true),{ok:false,rejectedBeforeWrite:true,message:'Invalid quantity'});
assert.equal(writesToAdapter,writerCalls,'Editable rejection must occur before any writer');
console.log('Blank quantity and partial-pallet submission scenarios passed');

const metaResolve=new Function(fs.readFileSync('src/ProductIndexPreview.gs','utf8')+entryApi+
 '\nreturn invInventoryFinishedGoodFilters_;')();
const filterData=metaResolve(
 [{ProductID:'P1',WSFinishedGoodsID:'W1',BrandID:'B1',SubtypeID:'',UnitsPerCase:'12',SizeML:'500'}],
 [{ProductID:'P1',ReleaseType:'750mL Vodka'}],
 [{BrandReleaseTypeID:'T1',BrandID:'B1',ReleaseTypeName:'750mL Vodka',Flavor:'Blood Orange',SizeML:'750',UnitsPerCase:'12'}],
 [{BrandID:'B1',BrandName:'Pickers'}]);
assert.deepStrictEqual(filterData,[{id:'W1',brand:'Pickers',subtype:'750mL Vodka',flavor:'Blood Orange',size:'750 mL'}]);
const mapPreview=new Function(fs.readFileSync('src/LocationComparison.gs','utf8')+'\nreturn invBuildLocationComparison_;')();
const location=[{LocationID:'L',Warehouse:'Lynnville',Bay:'1',Active:true}];
const declared=(Team,EntryMethod)=>({SessionID:'S',LocationID:'L',Status:'ACTIVE',Team,EntryMethod,WSItemID:'',UOM:'',Quantity:0});
const mapCard=entries=>mapPreview('S',location,[],entries).locations[0];
assert.strictEqual(mapCard([declared('A','NO_COUNT')]).color,'yellow');
const matchedSkips=mapCard([declared('A','NO_COUNT'),declared('B','NO_COUNT')]);
assert.strictEqual(matchedSkips.color,'green');
assert.strictEqual(matchedSkips.noCountA,true);
assert.strictEqual(matchedSkips.emptyA,false);
assert.strictEqual(mapCard([declared('A','NO_COUNT'),declared('B','EMPTY')]).color,'red');
assert.strictEqual(mapCard([declared('A','NO_COUNT'),declared('A','EMPTY')]).color,'red');
console.log('SPIRITS catalog filter metadata and distinct No Count map states passed');

// Apps Script strips <meta> from the child template. Verify the top-level output,
// including the actual Counts route and its existing administrator check.
{
 const vm=require('vm');
 const mkOutput=file=>({
  file,meta:{},title:null,
  addMetaTag(name,content){this.meta[name]=content;return this;},
  setTitle(title){this.title=title;return this;}
 });
 let checks=0,allowed=true,scannerHost=null;
 const server=vm.createContext({
  PropertiesService:{getScriptProperties:()=>({getProperty:key=>{assert.equal(key,'INVENTORY_LIVE_SCANNER_HOST');return scannerHost;}})},
  HtmlService:{createTemplateFromFile:file=>({evaluate(){return {...mkOutput(file),liveScannerUrl:this.liveScannerUrl};}}),createHtmlOutputFromFile:mkOutput},
  invRequireCounts_:()=>{checks++;if(!allowed)throw Error('Access denied');}
 });
 // Load the real Code.gs, then substitute the authorization boundary only.
 vm.runInContext(fs.readFileSync('src/Code.gs','utf8'),server);
 server.invRequireCounts_=()=>{checks++;if(!allowed)throw Error('Access denied');};
 for(const [event,file] of [[undefined,'Index'],[{parameter:{view:'entry'}},'InventoryEntry']]){
  const output=server.doGet(event);
  assert.strictEqual(output.file,file);
  assert.strictEqual(output.title,'BMD Inventory');
  assert.strictEqual(output.meta.viewport,'width=device-width, initial-scale=1');
 }
 assert.strictEqual(checks,1);
 for(const [host,want] of [[null,''],['personal.github.io',''],['scan.bsbco.com.example.com',''],
  ['scan.bsbco.com/path',''],['scan.bsbco.com@evil.example',''],['https://scan.bsbco.com',''],
  ['scan.bsbco.com:443',''],[' SCAN.bsbcO.com ','https://scan.bsbco.com/'],
  ['bmd-inventory-scan.pages.dev','https://bmd-inventory-scan.pages.dev/'],
  ['bmd-inventory-scan.pages.dev.example.com',''],['preview.bmd-inventory-scan.pages.dev',''],
  ['bmd-inventory-scan.pages.dev?x=1',''],['https://bmd-inventory-scan.pages.dev/','']]){
  scannerHost=host;
  assert.strictEqual(server.doGet({parameter:{view:'entry'}}).liveScannerUrl,want);
 }
 allowed=false;
 assert.throws(()=>server.doGet({parameter:{view:'entry'}}),/Access denied/);
 console.log('Apps Script Admin and Counts responses set the top-level phone viewport');
}

const countHeader=entryHtml.match(/<header class="count-header">([\s\S]*?)<\/header>/)?.[1];
assert(countHeader&&['entryTopTabs','productTab','quantitiesTab','invBuild'].every(id=>countHeader.includes('id="'+id+'"')));
assert(!entryHtml.includes('<section class="notice">'),'No separate development banner on Counts');
assert(entryHtml.includes('writing-mode:vertical-rl'),'Counts navigation uses a vertical rail');

const countFit=cameraUi.countFitForViewport;
assert.equal(countFit(390,390,844,true),1,'Normal mobile layout must not be enlarged twice');
assert.equal(countFit(980,390,844,true),2.51,'Compensate for a verified virtual desktop width on a portrait phone');
assert.equal(countFit(1440,390,844,false),1,'Desktop and browser zoom must not force phone fit');
assert.equal(countFit(980,800,1200,true),1,'A touch tablet must not be magnified as a phone');
assert.equal(countFit(980,844,390,true),1,'Landscape uses regular responsive sizing');
assert.equal(countFit(980,0,844,true),1,'Missing screen metrics must not change sizing');

assert(!entryHtml.includes('Stats for Nerds'),'Counts no longer exposes the performance monitor');
assert(html.includes('Stats for Nerds'),'Admin retains the performance monitor');

// Navigation arranges existing controls without moving or invoking their endpoints.
const moduleTabs={
 map:['locations'],admin:['session','users'],
 discrepancies:['location-comparison','erp-comparison'],reports:['executive-report','corporate-report'],
 tools:['legacy-catalog','ownership-exclusions','legacy-uom']
};
for(const [key,tabs] of Object.entries(moduleTabs)){
 assert(html.includes('id="module-'+key+'"'));
 for(const tab of tabs)if(key!=='map')assert(html.includes('aria-controls="view-'+tab+'"'));
}
assert.match(html,/id="view-users"[\s\S]*?id="users"[\s\S]*?<\/section>/);
assert(!html.includes('id="view-ws-snapshot"')&&!html.includes('id="tab-ws-snapshot"'));
const legacyPanel=html.match(/<section[^>]*id="view-legacy-uom"[^>]*>([\s\S]*?)<\/section>/)?.[1];
assert(legacyPanel&&['loadExtendedSnapshots','extendedSnapshot','snapshotStatus','viewExtended'].every(id=>legacyPanel.includes('id="'+id+'"')));
assert(!html.includes('id="refreshMap"'));
assert(!/pollLocationComparison|LOCATION_REFRESH_MS|setInterval\(|visibilitychange/.test(script[1]),'No background refresh or visibility-based reload');
assert(!html.includes('id="mapDetail"'));
assert(!html.includes('id="tab-locations"'),'Map opens directly to its only view');
assert.match(html,/id="view-location-comparison"[\s\S]*?id="mapStatus"[\s\S]*?id="locationReconciliation"[\s\S]*?id="mapEntriesRows"/);
assert(script[1].includes("activeInventoryMenu==='discrepancies'&&activeInventoryTab==='location-comparison')refreshLocationMap()"));
const navStart=script[1].indexOf('const inventoryModules=');
const navEnd=script[1].indexOf("for(const c of Object.values(reportInputs))",navStart);
const navEls=new Map();
const getNav=id=>{
 if(id==='tab-locations')return null;
 if(!navEls.has(id))navEls.set(id,{hidden:true,attributes:{},setAttribute(k,v){this.attributes[k]=v;},removeAttribute(k){delete this.attributes[k];}});
 return navEls.get(id);
};
const buttons=Object.keys(moduleTabs).map(key=>Object.assign(getNav(key),{dataset:{inventoryMenu:key}}));
const loadNav=new Function('el','document','data','let wsInlineUpload=false;'+script[1].slice(navStart,navEnd)+'\nreturn {showInventoryMenu,inventoryDestination};');
const fakeNavDoc={querySelectorAll:()=>buttons};
const adminNav=loadNav(getNav,fakeNavDoc,{user:{role:'administrator'}});
assert.deepStrictEqual(adminNav.inventoryDestination('constructor','erp-comparison'),['admin','session']);
assert.deepStrictEqual(adminNav.inventoryDestination('map','session'),['map','locations']);
for(const [key,tabs] of Object.entries(moduleTabs)){
 for(const tab of tabs){
  adminNav.showInventoryMenu(key,tab);
  for(const [other,otherTabs] of Object.entries(moduleTabs)){
   assert.equal(getNav('module-'+other).hidden,other!==key);
   for(const otherTab of otherTabs)assert.equal(getNav('view-'+otherTab).hidden,otherTab!==tab);
  }
  assert.equal(getNav(key).attributes['aria-current'],'page');
  assert.equal(getNav('invPerfToggle').hidden,key!=='admin');
 }
}
navEls.clear();
loadNav(getNav,fakeNavDoc,{user:{role:'counter'}}).showInventoryMenu('reports','executive-report');
assert(getNav('admin').hidden,'Non-administrators cannot reveal admin modules through navigation');

const adminSessionPanel=html.slice(html.indexOf('id="view-session"'),html.indexOf('id="view-users"'));
assert(adminSessionPanel&&!adminSessionPanel.includes('<select'),'Admin Session has no session selector');
assert(adminSessionPanel.includes('id="closeSession"')&&adminSessionPanel.includes('id="newSessionControls"')&&adminSessionPanel.includes('id="recentSessions"'));

for(const id of ['setupValidateCATALOG','setupImportCATALOG','setupValidateGROUNDED','setupImportGROUNDED','setupValidateLATEST','setupImportLATEST','sessionValidateOfficial'])
 assert(adminSessionPanel.includes('id="'+id+'"'));
assert(!html.includes('id="tab-product-index"'));
assert.match(adminSessionPanel,/<div class="setup-grid">[\s\S]*?<h3>Session<\/h3>[\s\S]*?<h3>Product Index<\/h3>[\s\S]*?<h3>WS Baseline Inventory<\/h3>[\s\S]*?<h3>Latest WS Snapshot<\/h3>/);
assert.match(html,/id="view-erp-comparison"[\s\S]*?id="erpComparisonResults"/);

// The CI entry for this suite also runs the server-side session lifecycle checks.
require('./admin-session-lifecycle.test.js');

const userPanel=html.match(/<section[^>]*id="view-users"[^>]*>([\s\S]*?)<\/section>/)?.[1];
assert(userPanel&&['addInventoryUser','inventoryUserEditor','cancelUserEdit','users'].every(id=>userPanel.includes('id="'+id+'"')));
assert(userPanel.includes('id="employeeCountsState"'));
require('./admin-manage-users.test.js');
require('./inventory-counter-access.test.js');

require('./product-index-rename.test.js');
require('./session-product-index.test.js');
require('./ws-snapshot-versions.test.js');
require('./product-index-name-refresh.test.js');

{
 const nodes=new Map(),sent=[];
 const el=id=>{if(!nodes.has(id))nodes.set(id,{id,value:'',children:[],append(node){this.children.push(node);},
  replaceChildren(){this.children=[];},setAttribute(k,v){this[k]=v;},addEventListener(event,fn){this[event]=fn;}});return nodes.get(id);};
 const time='2026-12-03T11:00:00Z',rawAt='2026-12-03T10:01:00Z',fgAt='2026-12-03T10:02:00Z';
 let ready=false,catalog=null,grounded=null,latest=null,sessionId='',replacementWord=null,promptCount=0,otsExcluded=false;
 const run={
  withSuccessHandler(fn){this.success=fn;return this;},withFailureHandler(){return this;},
  apiInventoryAdminSessionSetupStatus(){this.success({sessionId,otsExcluded,draftId:catalog&&!sessionId?'INV-1':'',catalog,grounded,latest,historical:[]});},
  apiInventoryAdminSetOtsExclusion(p){sent.push(['ots',p]);otsExcluded=p.enabled;this.success({sessionId,otsExcluded});},
  apiInventoryAdminValidateSessionUpload(p){sent.push(['validate',p]);this.success({mode:p.mode,ready,review:ready?'review':'',
    issueCount:ready?0:1,issues:ready?[]:[{id:'166656',reason:'Duplicate'}],products:5,balances:7});},
  apiInventoryAdminImportSessionUpload(p){
   sent.push(['import',p]);
   if(p.mode==='CATALOG')catalog={uploadedAt:time,rawAt,fgAt};else if(p.mode==='GROUNDED')grounded=latest={uploadedAt:time,rawAt,fgAt};
   else latest={uploadedAt:'2026-12-03T12:00:00Z',cutoff:fgAt};
   this.success({ok:true});
  },
 };
 const start=script[1].indexOf('let sessionSetup='),end=script[1].indexOf('let extendedRows=',start);
 const ui=new Function('el','document','invRun','confirm','prompt','data',
  'let sessionSaving=false,adminSessionHistory=[];\n'+script[1].slice(start,end)+'\nreturn {loadSessionSetup,validateSessionSetupUpload,importSessionSetupUpload,setupTimestampDetails};')(
  el,{createElement:()=>el('node-'+nodes.size)},()=>run,()=>true,()=>{promptCount++;return replacementWord;},{sessions:[]});
 ui.loadSessionSetup('');assert(el('sessionOtsControls').hidden);
 el('inventoryName').value='Test session';el('inventoryName').input();
 assert(el('createSession').disabled);assert(el('setupValidateGROUNDED').disabled);assert(el('setupValidateLATEST').disabled);
 ui.validateSessionSetupUpload('CATALOG');
 assert(el('setupImportCATALOG').hidden);
 assert.match(el('setupIssuesCATALOG').children[0].textContent,/166656.*Duplicate/);
 ready=true;ui.validateSessionSetupUpload('CATALOG');
 assert(!el('setupImportCATALOG').hidden);ui.importSessionSetupUpload('CATALOG');
 assert(!el('setupValidateGROUNDED').disabled);assert(el('createSession').disabled);
 assert.equal(el('setupStampCATALOG').textContent,[
  'Uploaded: '+new Date(time).toLocaleString(),'WS raw materials source: '+new Date(rawAt).toLocaleString(),
  'WS finished goods source: '+new Date(fgAt).toLocaleString()
 ].join('\n'));
 assert.match(ui.setupTimestampDetails(null,true),/Uploaded: Not recorded.*WS source timestamp: Not recorded/s);
 ui.validateSessionSetupUpload('GROUNDED');ui.importSessionSetupUpload('GROUNDED');
 assert(!el('createSession').disabled);assert(el('setupValidateLATEST').disabled);
 assert.deepEqual(sent.at(-1)[1],{mode:'GROUNDED',draftId:'INV-1',sessionId:'',review:'review',confirm:'IMPORT_SESSION_UPLOAD'});
 assert.equal(el('setupStampGROUNDED').textContent,el('setupStampLATEST').textContent);
 sessionId='INV-1';ui.loadSessionSetup(sessionId);
 assert(!el('sessionOtsControls').hidden);
 el('sessionOtsToggle').click();
 assert.deepEqual(sent.at(-1),['ots',{sessionId:'INV-1',enabled:true,expected:false}]);
 assert.equal(el('sessionOtsToggle')['aria-pressed'],'true');
 assert.match(el('sessionOtsStatus').textContent,/excluded/);
 ui.loadSessionSetup(sessionId,true);
 assert.equal(el('sessionOtsToggle')['aria-pressed'],'true');
 el('sessionOtsToggle').click();
 assert.deepEqual(sent.at(-1),['ots',{sessionId:'INV-1',enabled:false,expected:true}]);
 assert.equal(el('sessionOtsToggle')['aria-pressed'],'false');
 assert(!el('setupValidateLATEST').disabled);
 ui.validateSessionSetupUpload('LATEST');ui.importSessionSetupUpload('LATEST');
 assert.notEqual(el('setupStampGROUNDED').textContent,el('setupStampLATEST').textContent);
 assert(el('setupStampLATEST').textContent.includes('WS source timestamp: '+new Date(fgAt).toLocaleString()));
 assert.equal(promptCount,0,'First baseline and latest never require a word');
 ui.validateSessionSetupUpload('GROUNDED');
 const beforeReplace=sent.length;
 ui.importSessionSetupUpload('GROUNDED');
 assert.equal(sent.length,beforeReplace,'Cancel cannot send the import');
 replacementWord='no';ui.importSessionSetupUpload('GROUNDED');
 assert.equal(sent.length,beforeReplace,'Wrong word cannot send the import');
 assert.match(el('setupResultGROUNDED').textContent,/Type REPLACE exactly/);
 replacementWord='REPLACE';ui.importSessionSetupUpload('GROUNDED');
 assert.equal(sent.at(-1)[1].replacementWord,'REPLACE');
 assert.equal(el('setupStampGROUNDED').textContent,el('setupStampLATEST').textContent);
}


require('./location-entries.test.js');
{
 const nodes=new Map(),requests=[];
 const doc={};
 const node=id=>{if(!nodes.has(id))nodes.set(id,{id,value:'',children:[],append(x){this.children.push(x);},
   appendChild(x){this.children.push(x);},replaceChildren(){this.children=[];},addEventListener(event,fn){this[event]=fn;},
   showModal(){this.open=true;},close(){this.open=false;},focus(){this.focused=true;},querySelector(){return tiles(this)[0];},setAttribute(k,v){this[k]=v;}});
  return nodes.get(id);};
 const data={locations:[
  {warehouse:'Pulaski',bay:'Bay 1',locationId:'PRA',color:'red',differences:['P1|Each']},
  {warehouse:'Lynnville',bay:'Bay 1',locationId:'LRA',color:'yellow',differences:[]},
  {warehouse:'Lynnville',bay:'Bay 2',locationId:'LRB',color:'green',differences:[]}
 ],invalid:[]};
 const savedAt=Date.UTC(2026,11,3,21);
 const zoneLine={entryId:'L1',revision:2,qty:10,unit:'Each',user:'b@example.com',canEdit:true,canVoid:true};
 const comparison={items:[
  {id:'P2',name:'Matches',status:'match',totalA:15,totalB:15,linesA:[],linesB:[]},
  {id:'P1',name:'Cap',status:'mismatch',totalA:9,totalB:10,difference:-1,unit:'Each',linesA:[],linesB:[zoneLine]}
 ],notices:[]};
 const makeEntry=(entryId,user,team,location)=>({entryId,stamp:savedAt,user,team,location,item:'Sample',materialClass:'Packaging',
  kind:'Count',other:2,otherUnit:'Each',notes:'Verified',status:'ACTIVE'});
 const run={
  withSuccessHandler(fn){this.success=fn;return this;},withFailureHandler(fn){this.failure=fn;return this;},
  apiInventoryAdminLocationComparison(input){requests.push(['map',input]);this.success(data);},
  apiInventoryAdminLocationEntries(input){
   requests.push(['entries',input]);
   const entry=input.warehouse==='Lynnville'?makeEntry('L1','b@example.com','B',input.bay==='Bay 2'?'LRB':'LRA'):
    makeEntry(input.after?'P2':'P1','a@example.com','A','PRA');
   this.success({sessionId:'S',rows:[entry],total:input.warehouse?1:2,next:input.warehouse||input.after?null:'P1',
    reconciliation:input.locationId?comparison:null});
  },
  apiInventoryAdminEditCountQty(input){requests.push(['edit',input]);this.success({ok:true});},
  apiInventoryAdminVoidCountLine(input){requests.push(['void',input]);this.success({ok:true});}
 };
 const start=script[1].indexOf('let locationMapData='),end=script[1].indexOf('function adminMessage',start);
 const tiles=n=>n.children.flatMap(c=>c.tag==='button'?[c]:tiles(c));
 doc.createElement=tag=>Object.assign(node('generated-'+nodes.size),{tag});
 const ui=new Function('el','document','activeSession','invRun','crypto',script[1].slice(start,end)+'\nreturn {refreshLocationMap,renderMapGroups};')(
  node,doc,()=>({id:'S'}),()=>run,{randomUUID:()=>'fixture-uuid-number'});

 const rackFixture=[
  ['LRA-C1-L1','Lynnville','Bay 2','green'],['PRA-C10-L2','Pulaski','Bay 1','neutral'],
  ['PRB-C1-L1','Pulaski','Bay 1','green'],['PRA-C1-L1','Pulaski','Bay 1','yellow'],
  ['PRA-C2-L4','Pulaski','Bay 1','red'],['PRA-C1-L4','Pulaski','Bay 1','green'],
  ['LANE PA','Pulaski','Bay 1','neutral'],['PRA-C1-L1-ANNEX','Pulaski','Bay 10','neutral']
 ].map(([locationId,warehouse,bay,color])=>({locationId,warehouse,bay,color}));
 const grid=node('fixtureMap');
 ui.renderMapGroups(grid,rackFixture,rackFixture);
 assert.deepEqual(grid.children.map(w=>w.children[0].textContent),['Pulaski','Lynnville']);
 assert.deepEqual(grid.children[0].children.slice(1).map(b=>b.children[0].textContent),['Bay 1','Bay 10']);
 const bay=grid.children[0].children[1];
 assert.deepEqual(bay.children.slice(1).map(r=>r.children[0].textContent),['Rack A (PRA)','Rack B (PRB)',undefined]);
 assert.equal(bay.children[3].children[0].children[0].textContent,'Lane group 1');
 const rack=bay.children[1].children[1].children[0];
 assert.deepEqual(rack.children[0].children[0].children.slice(1).map(x=>x.textContent),['Column 1','Column 2','Column 10']);
 assert.deepEqual(rack.children[1].children.map(r=>r.children[0].textContent),['Level 4','Level 2','Level 1']);
 assert.deepEqual(tiles(rack).map(t=>t.textContent),['PRA-C1-L4','PRA-C2-L4','PRA-C10-L2','PRA-C1-L1']);
 assert.equal(rack.children[1].children[2].children[2].children[0].className,'map-rack-gap');
 assert.deepEqual(tiles(bay.children[2]).map(t=>t.textContent),['PRB-C1-L1']);
 grid.replaceChildren();
 ui.renderMapGroups(grid,rackFixture.filter(x=>x.warehouse==='Pulaski'),rackFixture.filter(x=>x.color==='red'));
 assert.deepEqual(tiles(grid).map(t=>t.textContent),['PRA-C2-L4'],'Status filters keep the rack grid and hide non-matches');
 assert.equal(grid.children[0].children.length,2,'A bay with no matching location is hidden');

 const laneIds=Array.from('ABCDEFGHIJKLMNOPQRSTUVWX',c=>'LANE P'+c);
 const make=(locationId,warehouse='Pulaski')=>({locationId,warehouse,bay:'Bay 1',color:'neutral'});
 const laneFixture=[...laneIds.map(id=>make(id)),...Array.from('123',n=>make('Temporary Location '+n)),
  make('Temporary Location'),make('LANE PY'),make('LANE PA','Lynnville')];
 const lanesGrid=node('laneFixtureMap');
 ui.renderMapGroups(lanesGrid,laneFixture,laneFixture);
 const walk=(n,cls)=>[...(n.className===cls?[n]:[]),...n.children.flatMap(x=>walk(x,cls))];
 const laneZones=walk(lanesGrid,'map-lane-groups');
 assert.equal(laneZones.length,1,'Only Pulaski gets the three custom lane groups');
 const expected=[
  [...laneIds.slice(0,4),'Temporary Location 1'],
  [...laneIds.slice(4,16),'Temporary Location 2'],
  [...laneIds.slice(16),'Temporary Location 3']
 ];
 assert.deepEqual(laneZones[0].children.map(n=>tiles(n).map(t=>t.textContent)),expected);
 assert.equal(tiles(lanesGrid).length,laneFixture.length,'Every location still renders exactly once');
 lanesGrid.replaceChildren();
 ui.renderMapGroups(lanesGrid,laneFixture,laneFixture.filter(x=>x.locationId==='Temporary Location 3'));
 assert.deepEqual(walk(lanesGrid,'map-lane-groups')[0].children.map(n=>n.children[0].textContent),['Lane group 3']);
 ui.refreshLocationMap();
 assert.equal(tiles(node('locationMap')).length,3);
 assert.deepEqual(tiles(node('locationMap')).map(c=>c.textContent),['PRA','LRA','LRB'],'Map tiles display only the location ID');
 assert.deepEqual(tiles(node('locationMap')).map(c=>c.className),['map-cell red','map-cell yellow','map-cell green']);
 assert.equal(tiles(node('locationMap'))[0]['aria-label'],'PRA, Pulaski, Bay 1, red');
 assert.equal(node('mapEntriesRows').children[0].children[0].textContent,new Date(savedAt).toLocaleString());
 assert.equal(node('mapEntriesRows').children[0].children[1].textContent,'a@example.com');
 assert.equal(node('mapEntriesRows').children[0].children[2].textContent,'Count 1');
 node('mapEntriesMore').click();
 assert.equal(requests.at(-1)[1].after,'P1');
 assert.equal(node('mapEntriesRows').children.length,2);
 node('mapWarehouse').value='Lynnville';node('mapWarehouse').change();
 assert.equal(tiles(node('locationMap')).length,2);
 assert.deepEqual(node('mapBay').children.map(x=>x.value),['','Bay 1','Bay 2']);
 node('mapBay').value='Bay 2';node('mapBay').change();
 assert.equal(tiles(node('locationMap')).length,1);
 assert.deepEqual(requests.at(-1)[1],{sessionId:'S',warehouse:'Lynnville',bay:'Bay 2',status:'',locationId:'',after:''});
 const cells=node('mapEntriesRows').children[0].children;
 assert.equal(cells[1].textContent,'b@example.com');assert.equal(cells[2].textContent,'Count 2');assert.equal(cells[3].textContent,'LRB');
 node('mapWarehouse').value='Pulaski';node('mapWarehouse').change();
 assert.equal(node('mapBay').value,'','Changing warehouse clears a bay outside the new warehouse');
 node('mapStatus').value='red';node('mapStatus').change();
 assert.equal(tiles(node('locationMap')).length,1);
 assert.equal(requests.at(-1)[1].status,'red');
 tiles(node('locationMap'))[0].click();
 assert(node('locationMap').hidden);
 assert(!node('locationReconciliation').hidden);
 assert.equal(requests.at(-1)[1].locationId,'PRA');
 assert.match(node('locationZoneStatus').textContent,/needs a third count/);
 const zoneTable=node('locationZoneRows').children[0];
 const zone=zoneTable.children[1];
 const summary=zone.children[0],expandButton=summary.children[0].children[0];
 assert.equal(expandButton.children[1].textContent,'Cap · Each','Mismatch precedes matching items');
 assert.equal(node('locationZoneContext').textContent,'Location: PRA');
 assert.equal(expandButton['aria-expanded'],'false');assert(zone.children[1].hidden);
 assert(!zoneTable.className.includes('zone-users-visible'));
 assert.equal(zoneTable.children[0].children[0].children[2].className,'zone-user');
 assert.equal(summary.children[2].textContent,'');
 assert.equal(summary.children[5].textContent,'');
 summary.click();
 assert.equal(expandButton['aria-expanded'],'true');assert.equal(zone.children[1].hidden,false);
 assert(zoneTable.className.includes('zone-users-visible'));
 assert.equal(zone.children[1].children[5].textContent,'b@example.com');
 expandButton.click({stopPropagation(){}});
 assert(zone.children[1].hidden);
 assert(!zoneTable.className.includes('zone-users-visible'));
 expandButton.click({stopPropagation(){}});
 assert.equal(zone.children[1].hidden,false);
 const actions=zone.children[1].children[6].children;
 assert.deepEqual(actions.map(b=>b.textContent),['Edit Qty','Void Line']);
 actions[0].click();assert(node('adminCountDialog').open);
 node('adminCountQuantity').value='9';node('adminCountReason').value='Verified recount';
 node('adminCountForm').submit({preventDefault(){}});
 const edit=requests.find(([kind])=>kind==='edit')[1];
 assert.equal(edit.locationId,'PRA');assert.equal(edit.target,'L1');assert.equal(edit.quantity,9);assert.equal(edit.reason,'Verified recount');assert.equal(edit.revision,2);
 assert.equal(node('adminCountDialog').open,false);
 const zoneAfter=node('locationZoneRows').children[0].children[1];
 assert.equal(zoneAfter.children[1].hidden,false,'A refresh after editing keeps the item open');
 zoneAfter.children[1].children[6].children[1].click();
 assert(node('adminCountQuantityField').hidden);
 node('adminCountReason').value='Duplicate count line';
 node('adminCountForm').submit({preventDefault(){}});
 const voided=requests.find(([kind])=>kind==='void')[1];
 assert.equal(voided.reason,'Duplicate count line');assert(!Object.hasOwn(voided,'quantity'));
 node('openLocationMap').click();
 assert(!node('locationMap').hidden);assert(node('locationReconciliation').hidden);
 assert.equal(node('mapStatus').value,'red');assert.equal(node('mapWarehouse').value,'Pulaski');
 assert.equal(requests.at(-1)[1].locationId,'');
 tiles(node('locationMap'))[0].click();
 assert(node('locationZoneRows').children[0].children[1].children[1].hidden,'New drill-down starts collapsed again');
 const beforeManual=requests.length;
 ui.refreshLocationMap();
 assert.equal(requests.length,beforeManual+2,'An intentional refresh loads the map and entries');
}

require('./admin-count-edit.test.js');
require('./location-zone.test.js');

require('./location-admin.test.js');
{
 const nodes=new Map(),requests=[],initial={id:'L-1',warehouse:'Main',bay:'01',type:'Rack',sortOrder:'1',active:true,revision:'r1'};
 let confirmDeactivation=false,readFailure=null,deadline=null;
 const node=id=>{
  if(!nodes.has(id))nodes.set(id,{id,value:id==='managedLocationFilter'?'active':'',children:[],
   append(x){this.children.push(x);},appendChild(x){this.children.push(x);return x;},replaceChildren(...children){this.children=children;},add(option){this.children.push(option);},addEventListener(event,fn){this[event]=fn;},
   showModal(){this.open=true;},close(){this.open=false;},focus(){},setAttribute(k,v){this[k]=v;}});
  return nodes.get(id);
 };
 let rows=[initial],groups=[{name:'Main',bays:['01','02']},{name:'Other',bays:['05']}];
 const runner={
  withSuccessHandler(fn){this.success=fn;return this;},withFailureHandler(fn){this.failure=fn;return this;},
  apiInventoryAdminOverview(input){
   assert.deepEqual(input,{section:'locations'});
   if(readFailure==='throw')throw Error('Transport unavailable');
   if(readFailure==='malformed'){this.success(null);return;}
   if(readFailure==='stalled')return;
   this.success({rows,groups});
  },
  apiInventoryAdminAddMapGroup(input){
   requests.push(input);
   if(input.kind==='warehouse'){
    groups=[...groups,{name:input.warehouse,bays:[]}];this.success({groups,warehouse:input.warehouse,bay:''});return;
   }
   if(input.bay==='bay1'){this.failure(Error('Bay already exists'));return;}
   groups=groups.map(g=>g.name===input.warehouse?{...g,bays:[...g.bays,input.bay]}:g);
   this.success({groups,warehouse:input.warehouse,bay:input.bay});
  },
  apiInventoryAdminSaveLocation(input){
   requests.push(input);
   const prior=rows.find(r=>r.id===input.id);
   const row={...prior,id:input.id,active:input.mode!=='deactivate',revision:'r'+requests.length,
    ...(input.mode==='create'||input.mode==='edit'?{warehouse:input.warehouse,bay:input.bay,type:input.type,sortOrder:input.sortOrder}:{})};
   rows=[...rows.filter(x=>x.id!==row.id),row];this.success({row});
  }
 };
 const start=script[1].indexOf('let managedGroups='),end=script[1].indexOf('const inventoryModules=',start);
 const sharedMap=script[1].slice(script[1].indexOf('function mapNameOrder('),script[1].indexOf('function renderLocationMap()'));
 const ui=new Function('el','document','invRun','data','confirm','setTimeout','clearTimeout','Option',sharedMap+script[1].slice(start,end)+'\nreturn {loadManagedLocations};')(
  node,{createElement:()=>node('element-'+nodes.size)},()=>runner,{user:{role:'administrator'},locations:[{LocationID:'L-BOOT',Warehouse:'Main',Bay:'01'}]},()=>confirmDeactivation,fn=>{deadline=fn;return 1;},()=>{deadline=null;},function Option(label,value){this.label=label;this.value=value;});
 readFailure='throw';ui.loadManagedLocations();
 const displayed=()=>node('managedLocationRows').children;
 assert.equal(displayed()[0].children[0].textContent,'L-BOOT','Show bootstrap rows immediately if the RPC fails');
 assert.match(node('managedLocationStatus').textContent,/Transport unavailable/);assert(!node('retryManagedLocations').hidden);
 assert(node('addManagedLocation').disabled);
 readFailure='malformed';node('retryManagedLocations').click();
 assert.match(node('managedLocationStatus').textContent,/did not return the location list/);
 readFailure='stalled';node('retryManagedLocations').click();deadline();
 assert.match(node('managedLocationStatus').textContent,/timed out/);
 readFailure=null;node('retryManagedLocations').click();
 assert(node('retryManagedLocations').hidden);assert(!node('addManagedLocation').disabled);
 const submit=()=>node('managedLocationForm').submit({preventDefault(){}});
 const actions=(n=0)=>displayed()[n].children[6].children;
 assert.equal(displayed()[0].children[0].textContent,'L-1');
 const saveGroup=()=>node('mapGroupForm').submit({preventDefault(){}});
 node('addMapWarehouse').click();assert(node('mapGroupDialog').open);assert(node('mapGroupWarehouseField').hidden);
 node('mapGroupName').value='New';saveGroup();assert.equal(requests.at(-1).kind,'warehouse');assert(!node('mapGroupDialog').open);
 node('addMapBay').click();assert(!node('mapGroupWarehouseField').hidden);
 node('mapGroupWarehouse').value='Main';node('mapGroupName').value='bay1';saveGroup();
 assert(node('mapGroupDialog').open);assert.match(node('mapGroupStatus').textContent,/already exists/);
 node('mapGroupName').value='Bay 11';saveGroup();assert(!node('mapGroupDialog').open);
 node('addManagedLocation').click();assert(node('managedLocationDialog').open);
 const bayValues=()=>node('managedLocationBay').children.map(o=>o.value);
 node('managedLocationWarehouse').value='Main';node('managedLocationWarehouse').change();
 assert.deepEqual(bayValues(),['','01','02','Bay 11']);
 node('managedLocationBay').value='Bay 11';
 node('managedLocationWarehouse').value='Other';node('managedLocationWarehouse').change();
 assert.deepEqual(bayValues(),['','05']);assert.equal(node('managedLocationBay').value,'');
 node('managedLocationId').value='L-2';node('managedLocationWarehouse').value='Main';node('managedLocationBay').value='02';
 submit();assert.equal(requests.at(-1).mode,'create');assert.equal(displayed().length,2);
 actions()[0].click();assert(node('managedLocationId').readOnly);
 node('managedLocationId').value='INVALID';node('managedLocationType').value='Floor';submit();
 assert.equal(requests.at(-1).id,'L-1');assert.equal(requests.at(-1).mode,'edit');
 const before=requests.length;actions()[1].click();assert.equal(requests.length,before);
 confirmDeactivation=true;actions()[1].click();
 assert.equal(requests.at(-1).mode,'deactivate');assert.equal(displayed().length,1);
 node('managedLocationFilter').value='inactive';node('managedLocationFilter').change();
 assert.equal(displayed()[0].children[0].textContent,'L-1');
 actions()[1].click();assert.equal(requests.at(-1).mode,'reactivate');
 assert.match(displayed()[0].children[0].textContent,/No locations/);

 // Admin map uses the same spatial renderer as Reconciliation, with editor tiles.
 const loc=(id,warehouse,bay,active=true)=>({...initial,id,warehouse,bay,active});
 rows=[loc('LRA-C1-L1','Lynnville','Bay 1'),loc('PRA-C2-L1','Pulaski','Bay 1'),
  loc('PRB-C1-L1','Pulaski','Bay 1'),loc('PRA-C1-L4','Pulaski','Bay 1',false),
  loc('LANE PA','Pulaski','Bay 1'),loc('PRA-C1-L1','Pulaski','Bay 1'),loc('PRC-C1-L1','Pulaski','Bay 2')];
 node('managedLocationFilter').value='all';
 ui.loadManagedLocations();
 const tree=node('managedLocationMap');
 const labels=n=>[n.textContent,...n.children.flatMap(labels)].filter(Boolean);
 const tiles=n=>[...(n.className?.startsWith('map-cell ')?[n]:[]),...n.children.flatMap(tiles)];
 assert.deepEqual(tree.children.map(x=>x.children[0].textContent),['Pulaski','Lynnville']);
 assert.deepEqual(labels(tree.children[0]).filter(t=>/^Bay|^Rack|^Lane group/.test(t)),['Bay 1','Rack A (PRA)','Rack B (PRB)','Lane group 1','Bay 2','Rack C (PRC)']);
 assert.deepEqual(tiles(tree).map(x=>x.textContent),['PRA-C1-L4','PRA-C1-L1','PRA-C2-L1','PRB-C1-L1','LANE PA','PRC-C1-L1','LRA-C1-L1']);
 const inactive=tiles(tree)[0];
 assert.match(inactive.className,/inactive/);
 const previousRequests=requests.length;
 inactive.click();assert(node('managedLocationDialog').open);assert.equal(node('managedLocationId').value,'PRA-C1-L4');
 assert.equal(requests.length,previousRequests,'Clicking a map tile only opens the editor');
 node('cancelManagedLocation').click();
 node('managedLocationFilter').value='active';node('managedLocationFilter').change();
 assert(!tiles(tree).some(x=>x.textContent==='PRA-C1-L4'));
 node('managedLocationSearch').value='prb';node('managedLocationSearch').input();
 assert.deepEqual(tiles(tree).map(x=>x.textContent),['PRB-C1-L1']);
 console.log('PASS: Map add/edit, warehouse/bay setup, scoped dropdowns, fixed ID, and status changes');
}

{
 const nodes=new Map();
 const node=id=>{
  if(!nodes.has(id))nodes.set(id,{children:[],value:id==='erpSession'?'S':'',append(x){this.children.push(x);},
   replaceChildren(){this.children=[];},addEventListener(name,fn){this[name]=fn;},setAttribute(k,v){this[k]=v;},
   showModal(){this.open=true;},close(){this.open=false;},focus(){}});
  return nodes.get(id);
 };
 const report={sessionId:'S',originalSnapshotId:'BASE',grounded:{},latest:{},bothTeamsStarted:true,invalid:[],locationReadiness:{total:3,allGreen:false,neutral:1,yellow:1,red:1,issues:0},items:[
  {id:'100',name:'Water Bottles',materialClass:'Packaging',unit:'Each',teamsMatch:true,physical:2,originalWS:5,originalDifference:-3,officialWS:2,difference:0,locationCounts:[{locationId:'Location 1',physical:1},{locationId:'Location 2',physical:1}]},
  {id:'200',name:'Sample FG',materialClass:'Finished Good',unit:'Case',teamsMatch:false,teamA:3,teamB:2,originalWS:40+2/6,originalDifference:null,officialWS:2,difference:null,baselineUnits:{cases:40,bottles:2},
   locationCounts:[{locationId:'Location 1',physical:null,teamA:3,teamB:2,unitsA:{cases:2,bottles:6},unitsB:{cases:2,bottles:0}},
    {locationId:'Location 2',physical:4,teamA:4,teamB:4,unitsA:{cases:3,bottles:6},unitsB:{cases:4,bottles:0}}]}
 ]};
 const writes=[];
 const run={withSuccessHandler(fn){this.success=fn;return this;},withFailureHandler(fn){this.failure=fn;return this;},
  apiInventoryAdminReconciliationPreview(req){assert.equal(req.sessionId,'S');this.success(report);},
  apiInventoryAdminSaveErpReview(req){
   writes.push(req);
   if(req.value==='fail'){this.failure(Error('Save failed.'));return;}
   const item=report.items.find(r=>r.id===req.itemId);
   this.success({status:'',note:'',...item.review,[req.field]:req.value,revision:'r'+writes.length});
  }};
 const start=script[1].indexOf('const erpStatusChoices='),end=script[1].indexOf('let extendedRows=',start);
 const erp=new Function('el','document','invRun','setupTime','let erpReadVersion=0;'+script[1].slice(start,end)+'\nreturn {syncErpActiveSession};')(
  node,{createElement:()=>node('erp-'+nodes.size)},()=>run,()=>'snapshot time');
 erp.syncErpActiveSession(null);
 assert.equal(node('erpSessionName').textContent,'No active session');
 assert(node('loadErpComparison').disabled);
 assert(!html.includes('id="erpSession"'));
 assert.match(html,/id="navDiscrepancies"[^>]*>Reconciliation<\/button>/);
 assert.match(html,/id="module-discrepancies"[^>]*><h2>Reconciliation<\/h2>/);
 erp.syncErpActiveSession({id:'S',name:'Test1'});
 assert.equal(node('erpSessionName').textContent,'Active session: Test1');
 node('loadErpComparison').click();
 assert(!node('erpLocationWarning').hidden);assert.match(node('erpLocationWarningText').textContent,/1 not started, 1 in progress, 1 need review/);
 let opened=false;node('tab-location-comparison').click=()=>{opened=true;};
 node('erpOpenLocationComparison').click();assert(opened);
 const getTable=()=>node('erpComparisonResults').children[0].children[0];
 const [head,body]=getTable().children;
 assert.deepEqual(head.children[0].children.map(n=>n.children[0].textContent),
  ['Item','Class of material','Count','WS Baseline','Difference','Status','Note','WS Latest Snapshot','Difference']);
 assert.equal(head.children[0].children[4].title,'Count minus WS Baseline');
 assert.equal(head.children[0].children[8].title,'Count minus WS Latest Snapshot');
 const rowValues=row=>row.children.filter((_,i)=>i!==5&&i!==6).map((n,i)=>i===0?n.children[0].textContent:n.textContent);
 assert.deepEqual(rowValues(body.children[0]),['+ Water Bottles','Packaging','2 Each','5','-3','2','0']);
 assert.deepEqual(rowValues(body.children[1]),['+ Sample FG','Finished Goods','A 3 / B 2 Case','40.333333','—','2','—']);
 const rows=()=>getTable().children[1].children;
 const header=i=>getTable().children[0].children[0].children[i];
 header(3).children[0].click();assert.equal(rows()[0].children[0].children[0].textContent,'+ Water Bottles');
 assert.equal(header(3)['aria-sort'],'ascending');
 header(3).children[0].click();assert.equal(rows()[0].children[0].children[0].textContent,'+ Sample FG');
 assert.equal(header(3)['aria-sort'],'descending');
 header(3).children[0].click();
 const toggle=()=>rows()[0].children[0].children[0].click({stopPropagation(){}});
 assert.equal(rows().length,2);
 rows()[0].click({target:{closest:()=>null}});
 assert.equal(rows().length,3);
 assert.equal(rows()[0].children[0].children[0]['aria-expanded'],'true');
 const detail=rows()[1].children[0].children[0].children[0].children[2].children;
 assert.deepEqual(detail.map(row=>row.children.map(c=>c.textContent)),[['Location 1','1 Each'],['Location 2','1 Each']]);
 toggle();assert.equal(rows().length,2);
 rows()[1].children[0].children[0].click({stopPropagation(){}});
 const tables=rows()[2].children[0].children[0].children;
 const [physical,baseline]=tables;
 assert.equal(physical.children[0].textContent,'Physical counts by location');
 assert.deepEqual(physical.children[2].children.map(r=>r.children.map(c=>c.textContent)),
  [['Location 1','A 3 Case / B 2 Case','A 2 / B 2','A 6 / B 0'],['Location 2','4 Case','A 3 / B 4','A 6 / B 0']]);
 assert.match(baseline.children[0].textContent,/item total \(all locations\)/);
 assert.deepEqual(baseline.children[2].children[0].children.map(c=>c.textContent),['40.33','40','2']);
 rows()[1].children[0].children[0].click({stopPropagation(){}});
 const filter=node('erpMaterialFilter');
 assert.deepEqual(filter.children.map(x=>x.value),['','Packaging','Finished Goods']);
 filter.value='Packaging';filter.change();assert.equal(rows().length,1);
 const selectStatus=value=>{const sel=rows()[0].children[5].children[0];sel.value=value;sel.change();};
 selectStatus('Match');
 assert.deepEqual(writes.at(-1),{sessionId:'S',baselineId:'BASE',itemId:'100',field:'status',value:'Match',revision:''});
 assert.match(rows()[0].children[5].className,/erp-status-match/);
 selectStatus('Explained');
 assert.match(rows()[0].children[5].className,/erp-status-explained/);
 selectStatus('Unexplained');
 assert.match(rows()[0].children[5].className,/erp-status-unexplained/);
 rows()[0].children[6].children[0].click();
 assert(node('erpNoteDialog').open);
 node('erpNoteText').value='fail';node('erpNoteForm').submit({preventDefault(){}});
 assert(node('erpNoteDialog').open);assert.match(node('erpNoteMessage').textContent,/Save failed/);
 node('erpNoteText').value='Adjusted in WS';node('erpNoteForm').submit({preventDefault(){}});
 assert(!node('erpNoteDialog').open);
 assert.equal(writes.at(-1).field,'note');assert.equal(writes.at(-1).revision,'r3');
 assert.equal(rows()[0].children[6].children[0].textContent,'Adjusted in WS');
 filter.value='';filter.change();
 report.bothTeamsStarted=false;report.locationReadiness={allGreen:true,total:3};node('loadErpComparison').click();
 assert(node('erpLocationWarning').hidden);
 assert.equal(rows()[1].children[2].textContent,'Waiting for both teams');
 const fixture={physical:0,teamA:0,teamB:0,originalWS:0,officialWS:0,teamsMatch:true};
 report.items=[
  {...fixture,id:'1',name:'Packaging zero',materialClass:'Packaging'},
  {...fixture,id:'2',name:'Other class positive',materialClass:'Bulk Liquid',originalWS:30},
  {...fixture,id:'3',name:'Finished goods baseline only',materialClass:'Finished Goods',originalWS:5},
  {...fixture,id:'4',name:'Packaging latest only',materialClass:' packaging ',officialWS:7},
  {...fixture,id:'5',name:'Packaging counted only',materialClass:'Packaging',physical:0.5,teamA:0.5,teamB:0.5},
  {...fixture,id:'6',name:'FG one team counted',materialClass:'Finished Good',physical:null,teamA:1,teamsMatch:false}
 ];
 report.bothTeamsStarted=true;node('loadErpComparison').click();
 const names=()=>rows().map(r=>r.children[0].children[0].textContent.slice(2)).sort();
 assert.deepEqual(names(),['FG one team counted','Finished goods baseline only','Packaging counted only','Packaging latest only']);
 filter.value='Finished Goods';filter.change();
 assert.deepEqual(names(),['FG one team counted','Finished goods baseline only']);
 const matching={materialClass:'Finished Good',physical:2,teamsMatch:true,originalWS:2,originalDifference:1e-16,officialWS:5,difference:-3};
 report.items=[
  {...matching,id:'auto',name:'A default match'},
  {...matching,id:'manual',name:'B saved status',review:{status:'Explained',note:'Keep it',revision:'saved'}},
  {...matching,id:'unresolved',name:'C unresolved',physical:null,teamsMatch:false,originalDifference:null},
  {...matching,id:'latest',name:'D latest only matches',originalWS:5,originalDifference:-3,officialWS:2,difference:0},
  {...matching,id:'uncounted',name:'E uncounted',physical:0,originalWS:0,originalDifference:0,locationCounts:[]}
 ];
 const savedBefore=writes.length;node('loadErpComparison').click();
 const statuses=()=>Object.fromEntries(rows().map(r=>[r.children[0].children[0].textContent.slice(2),r.children[5].children[0].value]));
 assert.deepEqual(statuses(),{'A default match':'Match','B saved status':'Explained','C unresolved':'','D latest only matches':'','E uncounted':''});
 assert.match(rows().find(r=>r.children[0].children[0].textContent==='+ A default match').children[5].className,/erp-status-match/);
 assert.equal(writes.length,savedBefore);
 header(5).children[0].click();
 assert.deepEqual(rows().slice(0,2).map(r=>r.children[5].children[0].value),['Explained','Match']);
 const autoRow=rows().find(r=>r.children[0].children[0].textContent==='+ A default match');
 autoRow.children[6].children[0].click();
 node('erpNoteText').value='Note only';node('erpNoteForm').submit({preventDefault(){}});
 assert.equal(statuses()['A default match'],'Match');
 assert.equal(writes.at(-1).field,'note');
 assert.equal(report.items[0].review.status,'');
 report.items[0].originalDifference=-1;node('loadErpComparison').click();
 assert.equal(statuses()['A default match'],'');
 report.items=[{...matching,id:'ots',name:'OTS - sample',excludedFromCount:true,physical:null,
  originalWS:9,officialWS:10,originalDifference:null,difference:null,locationCounts:[]}];
 node('loadErpComparison').click();
 const excluded=rows()[0].children;
 assert.deepEqual(rowValues(rows()[0]),['+ OTS - sample','Finished Goods','—','9','—','10','—']);
 assert.equal(excluded[5].textContent,'Not counted');
 assert.equal(excluded[5].children.length,0,'Excluded items cannot be assigned a status');
 assert.equal(excluded[6].children.length,0,'Excluded items cannot be reviewed as discrepancies');
 console.log('PASS: ERP filter, bidirectional sort, independent differences and all review statuses and notes');
}

// Light is opt-in's safe default; switching never reloads the page or writes inventory.
{
 const entry=fs.readFileSync('src/InventoryEntry.html','utf8');
 const source=page=>page.match(/<script data-inventory-theme>([\s\S]*?)<\/script>/)?.[1];
 assert(source(html));assert.equal(source(html),source(entry),'Both Inventory views share the same preference handling');
 const saved=new Map();
 function run(page,storage){
  const documentElement={dataset:{}};
  const attrs={},callbacks={},clicks={};
  const window={localStorage:storage,addEventListener:(key,fn)=>callbacks[key]=fn};
  const document={documentElement,getElementById:id=>{
   assert.equal(id,'inventoryThemeToggle');
   return {setAttribute:(name,value)=>attrs[name]=value,addEventListener:(key,fn)=>clicks[key]=fn};
  }};
  new Function('window','document',source(page))(window,document);
  callbacks.DOMContentLoaded();
  return {get theme(){return documentElement.dataset.inventoryTheme;},attrs,callbacks,clicks};
 }
 const storage={getItem:key=>saved.get(key),setItem:(key,value)=>saved.set(key,value)};
 const counts=run(entry,storage);
 assert.equal(counts.theme,'light');assert.equal(counts.attrs['aria-pressed'],'false');
 counts.clicks.click();assert.equal(counts.theme,'dark');assert.equal(counts.attrs['aria-pressed'],'true');
 const admin=run(html,storage);
 assert.equal(admin.theme,'dark','The chosen theme survives navigating to the admin shell');
 admin.clicks.click();assert.equal(run(entry,storage).theme,'light');
 counts.callbacks.storage({key:'bmd.inventory.theme',newValue:'light'});assert.equal(counts.theme,'light');
 const blocked=run(entry,{getItem(){throw Error('blocked');},setItem(){throw Error('blocked');}});
 blocked.clicks.click();assert.equal(blocked.theme,'dark','Storage restrictions must not break the current page');
 for(const page of [html,entry]){
  assert.equal((page.match(/id="inventoryThemeToggle"/g)||[]).length,1);
  assert.match(page,/html\[data-inventory-theme="dark"\]\{color-scheme:dark;--inv-canvas:#0a0a0a;--inv-surface:#171717;/);
 }
 console.log('PASS: optional dark theme, light default, navigation persistence and blocked storage fallback');
}
