'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const header=['LocationID','Warehouse','Bay','LocationType','Active','SortOrder'];
const table=[header,['LRA-01','Lynnville','Bay 1','Rack',true,1],['OLD-01','Lynnville','Bay 3','',false,'']];
let admin=true,locked=false,canLock=true,writes=0,sessions=[],counts=[],journal=[];
const rows=()=>table.slice(1).map(r=>Object.fromEntries(header.map((h,i)=>[h,r[i]])));
const fakeSheet=table=>({
 getLastRow:()=>table.length,getMaxRows:()=>20,
 getRange(row,col,_height=1,width=1){
  const r=row-1,c=col-1;
  const values=v=>{assert(locked);while(table.length<=r)table.push(Array(6).fill(''));for(let i=0;i<v.length;i++)table[r][c+i]=v[i];writes++;};
  return {getDisplayValues:()=>[table[r].slice(c,c+width)],getValues:()=>table.slice(r,r+_height).map(row=>row.slice(c,c+width)),
   setValues:v=>values(v[0]),setValue:v=>values([v]),setNumberFormat:fmt=>assert.equal(fmt,'@')};
 }
});
const sheet=fakeSheet(table);
let groupTable=null;
const groupDb={getSheetByName:name=>{assert.equal(name,'MapGroups');return groupTable?fakeSheet(groupTable):null;},insertSheet:name=>{assert(locked);assert.equal(name,'MapGroups');assert.equal(groupTable,null);groupTable=[];return fakeSheet(groupTable);}};
const cached=[['P1','Test Item','Packaging','001',0,'Each','WS','',true]];
const context=vm.createContext({
 CacheService:{getScriptCache:()=>({get:()=>JSON.stringify(cached)})},
 LockService:{getScriptLock:()=>({tryLock:()=>{if(!canLock)return false;assert(!locked);locked=true;return true;},releaseLock:()=>{assert(locked);locked=false;}})},
 SpreadsheetApp:{openById:()=>groupDb,flush:()=>assert(locked)}
});
for(const file of ['Code.gs','LocationAdmin.gs','LocationComparison.gs'])vm.runInContext(fs.readFileSync('src/'+file,'utf8'),context);
Object.assign(context,{
 invRequireAdmin_:()=>{if(!admin)throw Error('Administrator required');return {email:'admin@example.test'};},
 invRows_:name=>({Locations:rows(),InventorySessions:sessions,CountEntries:counts})[name],
 invSheet_:()=>{assert(locked);return sheet;},
 invPalletJournalRows_:()=>{assert(locked);return journal;}
});
const read=()=>context.apiInventoryAdminOverview({section:'locations'}),save=context.apiInventoryAdminSaveLocation;
const addGroup=context.apiInventoryAdminAddMapGroup;
const get=id=>read().rows.find(r=>r.id===id);
const create={mode:'create',id:'  lra-02 ',warehouse:'  lynn ville ',bay:'bAY1',type:'Rack',sortOrder:'0'};
admin=false;assert.throws(read,/Administrator/);assert.throws(()=>save(create),/Administrator/);assert.throws(()=>addGroup({kind:'warehouse',warehouse:'New'}),/Administrator/);admin=true;
assert.throws(()=>save({...create,warehouse:'=1+1'}),/valid warehouse/);
assert.throws(()=>save({...create,bay:' '}),/valid bay/);
assert.throws(()=>save({...create,sortOrder:'-1'}),/Sort order/);
assert.throws(()=>save({...create,id:'old-01'}),/already exists/);
canLock=false;assert.throws(()=>save(create),/busy/);canLock=true;
assert.throws(()=>save({...create,bay:'Bay 11'}),/Add Bay/);
assert.throws(()=>save({...create,warehouse:'New warehouse'}),/Add Warehouse/);
assert.throws(()=>addGroup({kind:'warehouse',warehouse:' lynn ville '}),/already exists/);
assert.throws(()=>addGroup({kind:'bay',warehouse:'LYNNVILLE',bay:' Bay1 '}),/already exists/);
assert.throws(()=>addGroup({kind:'bay',warehouse:'LYNNVILLE',bay:' bay3 '}),/already exists/);
assert.throws(()=>addGroup({kind:'bay',warehouse:'Unknown',bay:'Bay 1'}),/existing warehouse/);
assert.equal(writes,0);
assert.equal(groupTable,null,'No database writes on read or invalid actions');
assert.deepEqual(JSON.parse(JSON.stringify(read().groups)),[{name:'Lynnville',bays:['Bay 1','Bay 3']}]);
const added=save(create).row;assert.equal(added.id,'LRA-02');assert.equal(added.warehouse,'Lynnville');assert.equal(added.bay,'Bay 1');assert.equal(added.sortOrder,'0');
assert.deepEqual(Array.from(context.invReference_().locations,r=>r.LocationID),['LRA-01','LRA-02']);
assert.throws(()=>save({...create,mode:'edit',id:'ANOTHER-ID',revision:added.revision}),/changed elsewhere/);
const newWarehouse=addGroup({kind:'warehouse',warehouse:'   Test    Warehouse '});
assert.equal(newWarehouse.warehouse,'Test Warehouse');
assert.equal(newWarehouse.groups.find(g=>g.name==='Test Warehouse').bays.length,0);
assert.throws(()=>addGroup({kind:'warehouse',warehouse:'testwarehouse'}),/already exists/);
assert.equal(addGroup({kind:'bay',warehouse:'TESTWAREHOUSE',bay:'bay1'}).bay,'Bay 1');
assert.equal(addGroup({kind:'bay',warehouse:'LYNNVILLE',bay:'bay9'}).bay,'Bay 9');
assert.throws(()=>addGroup({kind:'bay',warehouse:'lynn ville',bay:'BAY   9'}),/already exists/);
assert.deepEqual(Array.from(read().groups.find(g=>g.name==='Lynnville').bays),['Bay 1','Bay 3','Bay 9']);
assert.throws(()=>save({...create,bay:'Bay 9',warehouse:'Test Warehouse',id:'TEST'}),/Add Bay/);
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
console.log('PASS: location management role, permanent IDs, guarded warehouse and bay setup, safe archive and reactivation');
