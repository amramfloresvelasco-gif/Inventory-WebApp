'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const header=['LocationID','Warehouse','Bay','LocationType','Active','SortOrder'];
const table=[header,['LRA-01','Lynnville','Bay 1','Rack',true,1],['OLD-01','Lynnville','Bay 3','',false,'']];
let admin=true,locked=false,canLock=true,writes=0,sessions=[],counts=[],journal=[];
const rows=()=>table.slice(1).map(r=>Object.fromEntries(header.map((h,i)=>[h,r[i]])));
const sheet={
 getLastRow:()=>table.length,getMaxRows:()=>20,
 getRange(row,col,_height=1,width=1){
  const r=row-1,c=col-1;
  const values=v=>{assert(locked);while(table.length<=r)table.push(Array(6).fill(''));for(let i=0;i<v.length;i++)table[r][c+i]=v[i];writes++;};
  return {getDisplayValues:()=>[table[r].slice(c,c+width)],getValues:()=>[table[r].slice(c,c+width)],
   setValues:v=>values(v[0]),setValue:v=>values([v]),setNumberFormat:fmt=>assert.equal(fmt,'@')};
 }
};
const cached={products:[{id:'P1'}],locations:[{LocationID:'STALE'}]};
const context=vm.createContext({
 CacheService:{getScriptCache:()=>({get:()=>JSON.stringify(cached)})},
 LockService:{getScriptLock:()=>({tryLock:()=>{if(!canLock)return false;assert(!locked);locked=true;return true;},releaseLock:()=>{assert(locked);locked=false;}})},
 SpreadsheetApp:{flush:()=>assert(locked)}
});
for(const file of ['Code.gs','LocationAdmin.gs','LocationComparison.gs'])vm.runInContext(fs.readFileSync('src/'+file,'utf8'),context);
Object.assign(context,{
 invRequireAdmin_:()=>{if(!admin)throw Error('Administrator required');},
 invRows_:name=>({Locations:rows(),InventorySessions:sessions,CountEntries:counts})[name],
 invSheet_:()=>{assert(locked);return sheet;},
 invPalletJournalRows_:()=>{assert(locked);return journal;}
});
const read=()=>context.apiInventoryAdminOverview({section:'locations'}),save=context.apiInventoryAdminSaveLocation;
const get=id=>read().rows.find(r=>r.id===id);
const create={mode:'create',id:'  lra-02 ',warehouse:'Lynnville',bay:'02',type:'Rack',sortOrder:'0'};
admin=false;assert.throws(read,/Administrator/);assert.throws(()=>save(create),/Administrator/);admin=true;
assert.throws(()=>save({...create,warehouse:'=1+1'}),/valid warehouse/);
assert.throws(()=>save({...create,bay:' '}),/valid bay/);
assert.throws(()=>save({...create,sortOrder:'-1'}),/Sort order/);
assert.throws(()=>save({...create,id:'old-01'}),/already exists/);
canLock=false;assert.throws(()=>save(create),/busy/);canLock=true;
assert.equal(writes,0);
const added=save(create).row;assert.equal(added.id,'LRA-02');assert.equal(added.bay,'02');assert.equal(added.sortOrder,'0');
assert.deepEqual(Array.from(context.invReference_().locations,r=>r.LocationID),['LRA-01','LRA-02']);
assert.throws(()=>save({...create,mode:'edit',id:'ANOTHER-ID',revision:added.revision}),/changed elsewhere/);
const edit=save({...create,mode:'edit',id:added.id,bay:'Bay 9',revision:added.revision}).row;
assert.equal(edit.id,added.id);assert.equal(edit.bay,'Bay 9');
assert.throws(()=>save({mode:'deactivate',id:added.id,revision:added.revision}),/changed elsewhere/);
sessions=[{SessionID:'S1',Status:'OPEN'}];
counts=[{SessionID:'S1',LocationID:added.id}];
assert.throws(()=>save({mode:'deactivate',id:added.id,revision:edit.revision}),/count activity/);
counts=[];journal=[{SessionID:'S1',IntentJSON:JSON.stringify({locationId:added.id})}];
assert.throws(()=>save({mode:'deactivate',id:added.id,revision:edit.revision}),/pallet submission/);
sessions[0].Status='CLOSED';counts=[{SessionID:'S1',LocationID:added.id}];
assert.equal(save({mode:'deactivate',id:added.id,revision:edit.revision}).row.active,false);
assert.equal(counts.length,1);
assert.deepEqual(Array.from(context.invReference_().locations,r=>r.LocationID),['LRA-01']);
const retained=context.invLocationRowsWithHistory_(rows(),[{location:added.id}]);
assert(retained.find(r=>r.LocationID===added.id).HistoricalOnly);
assert(!retained.find(r=>r.LocationID==='OLD-01').Active);
assert.throws(()=>save({...create,id:'lra-02'}),/already exists/);
assert.equal(save({mode:'reactivate',id:added.id,revision:get(added.id).revision}).row.active,true);
assert.equal(table.length,4,'No duplicate or deleted rows');
assert.equal(locked,false);
console.log('PASS: location management role, permanent IDs, guards, safe archive and reactivation');
