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
const entryField=new Map();
const entryEl=id=>{
 if(!entryField.has(id))entryField.set(id,{
  value:({empty:'COUNT',casesPerPallet:'0',pallets:'1',bottles:'0'})[id]||'',
  checked:false,style:{},dataset:{},events:{},addEventListener(name,fn){this.events[name]=fn;},
  setAttribute(){},replaceChildren(){this.value='';},add(){},focus(){}
 });
 return entryField.get(id);
};
const countEntryDocument={getElementById:entryEl,querySelectorAll:()=>[],querySelector:()=>entryEl('quantitiesTab'),addEventListener(){}};
let onSuccess,sentRequest;
const entryRpc={
 withSuccessHandler(fn){onSuccess=fn;return this;},withFailureHandler(){return this;},
 apiInventoryEntryBootstrap(){onSuccess({sessions:[{id:'SESSION',name:'Test'}],products:[],locations:[
  {locationId:'LRA-C1-L1',barcode:'Scan-101',warehouse:'Lynnville',bay:'Bay 1'},
  {locationId:'Conflict-1',barcode:'Conflict-1',warehouse:'Lynnville',bay:'Bay 1'},
  {locationId:'conflict-1',barcode:'conflict-1',warehouse:'Lynnville',bay:'Bay 2'}
 ]});},
 apiInventoryEntrySubmit(request){sentRequest=request;}
};
new Function('document','Option','google','sessionStorage','globalThis','crypto',entryScript[1])(
 countEntryDocument,function(){},{script:{run:entryRpc}},{getItem:()=>null,setItem(){}},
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
entryEl('empty').value='EMPTY';
entryEl('stay').events.click();
assert.strictEqual(sentRequest.locationId,'LRA-C1-L1','Submit must use the original stored location ID');
console.log('Count-entry location casing, ambiguity and canonical submission passed');
