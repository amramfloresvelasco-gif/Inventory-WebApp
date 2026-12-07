const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto');
let calls=0,allow=true,active='Test1',locked=false,ready=true;
const ctx=vm.createContext({
 invRequireAdmin_:()=>{if(!allow)throw Error('Administrator permission required');},
 invActiveCatalogSession_:x=>{if(x.sessionId!==active)throw Error('No active session');return active;},
 invSession_:()=>({GroundedWSSnapshotID:'B1',LatestWSSnapshotID:'S2'}),
 invReconciliationPreview_:(_id,lockHeld)=>{assert(locked);assert.equal(lockHeld,true);calls++;return report;},
 invExecutiveSummaryStateFrom_:()=>ready?{ready:true,rows:[['Sample','Packaging',4,5,'Explained']]}:{ready:false,problems:['ERP still differs']},
 invSplitRegistered_:()=>({SnapshotID:'S2'}),invRows_:()=>[],invWsVersionMeta_:()=>({rawAt:'stamp'}),
 invCorpReadRaw_:()=>extra,
 invLatestReportSnapshot_:cfg=>({rows:cfg===ctx.INV_TANK_REPORT?tanks:barrels}),INV_TANK_REPORT:{},INV_BARREL_REPORT:{},
 LockService:{getScriptLock:()=>({tryLock(){assert(!locked);locked=true;return true;},releaseLock(){assert(locked);locked=false;}})},
 invProductIndexSha256_:s=>crypto.createHash('sha256').update(s).digest('hex'),
 Utilities:{newBlob:(s,mime,name)=>({s,mime,name}),zip:(parts,name)=>({name,getBytes:()=>JSON.stringify(parts.map(p=>p.name))}),base64Encode:bytes=>Buffer.from(bytes).toString('base64')}
});
const files=['CorporateRawSnapshot','CorporateCogs','ExecutiveSummary','CorporateReport'];
vm.runInContext(files.map(p=>fs.readFileSync('src/'+p+'.gs','utf8')).join('\n'),ctx);
// Use the real exporter and the real Corporate planner, with fixture COGS inputs.
vm.runInContext("invExecutiveSummaryStateFrom_=globalThis.testExecutiveState; invCorpReadRaw_=globalThis.testRawReader; invCorpReadCogs_=globalThis.fixtureCogs;",Object.assign(ctx,{
 testExecutiveState:()=>ready?{ready:true,rows:[['Sample','Packaging',4,5,'Explained']]}:{ready:false,problems:['ERP still differs']},
 testRawReader:()=>extra,fixtureCogs:()=>src
}));
const rows=(heads,data)=>data.map(r=>Object.fromEntries(heads.split(' ').map((h,i)=>[h,r[i]])));
const base='GNS (190 PF)',eleven='11x (190 PF)',orig='Original (80 PF)',pine='Pineapple (70 PF)';
const src={
 BMDV4Vendors:rows('VendorID VendorName Status',[['v','Supplier','Active']]),
 BMDV4VendorMaterials:rows('VendorID Category MaterialID MaterialName Price',[['v','bulk',base,base,1],['v','ingredients','1','Flavor',35],['v','packaging','2','Glass',0.2]]),
 COGSPurchasingDetails:[],COGSUnitCosts:rows('SourceType SourceID UOM CostPerUOM',[['BULK',eleven,'PG',99]]),COGSGlobalCosts:[],
 Products:rows('ProductID BrandID SizeML UnitsPerCase WSFinishedGoodsID SubtypeID',[['p','brand',750,12,'fg','s']]),
 Releases:[],BrandReleaseTypes:rows('BrandReleaseTypeID BrandID ReleaseTypeName SizeML UnitsPerCase Status',[['s','brand','Product',750,12,'Active']]),
 SubtypeBOM:rows('BrandReleaseTypeID RawMaterialId QuantityPerCase UOM',[['s','2',12,'Each']]),
 SubtypeRecipeAssignments:rows('BrandReleaseTypeID RecipeID',[['s','p']]),
 LiquidRecipes:rows('RecipeID RecipeName Status',[['p',pine,'Active'],['o',orig,'Active']]),
 LiquidRecipeGroups:rows('RecipeID GroupID QuantityPer100WG Method',[['p',1,70,'PG'],['o',1,80,'PG']]),
 LiquidRecipeMembers:rows('RecipeID GroupID InternalSpiritType SortOrder',[['p',1,pine,1],['p',1,orig,2],['p',1,eleven,3],['p',1,base,4],['o',1,orig,1],['o',1,eleven,2],['o',1,base,3]]),
 LiquidRecipeIngredients:rows('RecipeID RawMaterialId QuantityPer100WG UOM',[['p','1',1,'Gallons']])
};
const c=ctx.invCorpCogs_(src);
assert.equal(c.tankCost(base),1);
assert.equal(c.tankCost(eleven),1);
assert.equal(c.tankCost(orig),1);
assert.equal(c.tankCost(pine),1.5);
assert.equal(c.tankCost('Unknown (70 PF)'),null);
assert.equal(c.material('1','Gallons'),35);
assert(Math.abs(c.finished('fg')-(105*9/3.785411784/100*1.02+2.4))<1e-8);
assert.equal(c.finished('no cost'),null);
const report={items:[
 {id:'fg',name:'Pickers',materialClass:'Finished Good',physical:2.5,teamsMatch:true,unit:'Case'},
 {id:'2',name:'Glass',materialClass:'Packaging',physical:5,teamsMatch:true,unit:'Each'},
 {id:'hidden',name:'ots - sample',materialClass:'Packaging',physical:null,teamsMatch:false,unit:'Each'},
 {id:'bl',name:'Flavor',materialClass:'Blending Ingredient',physical:0,teamsMatch:true,unit:'Gallons'}
],bothTeamsStarted:true,invalid:[],locationReadiness:{issues:0}};
const extra=[['1','Flavor','Blending Ingredient','Gallons',2],['1','Flavor','Blending Ingredient','Gallons',3],
 ['e','Boots','Fermentation Support','Each',2],['x','SCG - excluded','Barrels','Each',99]];
const tanks=[['T-1',pine,50,70,35,''],['T-2',pine,50,70,35,''],['OTS - T-3',pine,90,70,63,''],['T-4','SCG Rum (70 PF)',100,70,70,'']];
const barrels=[['BarrelId','Name','OriginalPG','OwnerName','Extra'],
 ['a',62,'Bourbon','',['a','Own barrel',62,'','Preserved']],
 ['b',61,'Bourbon','',['b','SCG Sample',61,'','Excluded']]];
const sheets=ctx.invCorporateSheetRows_(report,extra,tanks,barrels,c);
const viewed=JSON.parse(JSON.stringify(sheets));
assert.deepEqual(viewed.map(x=>x.name),['Finished Goods','Dry and Raw Goods','Bulk Spirits','Barrels']);
assert.deepEqual(viewed[2].rows,[[pine,'PG',70,1.5]]);
assert(viewed[1].rows.some(r=>r[0]==='Flavor'&&r[3]===5&&r[4]===35));
assert(viewed[1].rows.some(r=>r[0]==='Boots'&&r[4]===null));
assert.deepEqual(viewed[3].rows,[['a','Own barrel',62,'','Preserved']]);
const parts=ctx.invInventoryXlsxParts_(sheets);
assert.match(parts['xl/workbook.xml'],/name="Barrels"/);
assert.match(parts['xl/worksheets/sheet4.xml'],/Preserved/);
assert(!JSON.stringify(parts).includes('Excluded'));
assert.equal(ctx.invExcelColumn_(55),'BD');
assert.match(parts['xl/worksheets/sheet3.xml'],/<v>1.5<\/v>/);
if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify(parts));
const raw=ctx.invCorpRawSource_([{Id:'one',RawMaterialId:'1',MaterialName:'Flavor',ClassOfMaterial:'BLENDING_INGREDIENT',UnitOfMeasure:'Gallons',Units:3},
 {Id:'two',RawMaterialId:'2',MaterialName:'SCG - excluded',ClassOfMaterial:'FERMENTATION_SUPPORT',UnitOfMeasure:'Pounds',Units:5}]);
assert.equal(raw.rows.length,1);
assert.equal(raw.rows[0][2],'Blending Ingredient');
const download=both=>ctx.apiInventoryAdminDownloadCorporateReport({sessionId:'Test1',both});
ready=false;
assert.equal(download(true).ready,false);
assert.equal(download(false).filename,'Corporate Inventory Report.xlsx');
ready=true;
const both=download(true);
assert.equal(both.filename,'Inventory Reports.zip');
assert.deepEqual(JSON.parse(Buffer.from(both.base64,'base64')),['Executive Inventory Summary.xlsx','Corporate Inventory Report.xlsx']);
assert.equal(calls,3,'One reconciliation read per export, including the combined export');
allow=false;
assert.throws(()=>download(true),/Administrator/);
assert.equal(locked,false);
console.log('Corporate tabs, co-packer filter, recipe inheritance, blank costs, raw barrel extract and combined export passed');
