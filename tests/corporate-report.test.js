const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto');
let calls=0,allow=true,active='Test1',locked=false,ready=true,failStore='',shiftOnRead=false;
const writes=[],saved=new Map(),fingerprints={barrels:'barrel-1',tanks:'tank-1'};
const plan=label=>{
 if(shiftOnRead)active='DifferentSession';
 return {rows:label==='barrels'?barrels:tanks,sourceAt:'2026-12-01T10:00:00.000Z',fingerprint:fingerprints[label]};
};
const ctx=vm.createContext({
 invRequireAdmin_:()=>{if(!allow)throw Error('Administrator permission required');return {email:'admin@example.test'};},
 invActiveCatalogSession_:x=>{if(x.sessionId!==active)throw Error('No active session');return active;},
 invSession_:()=>({GroundedWSSnapshotID:'B1',LatestWSSnapshotID:'S2'}),
 invReconciliationPreview_:(_id,lockHeld)=>{assert(locked);assert.equal(lockHeld,true);calls++;return report;},
 invExecutiveSummaryStateFrom_:()=>ready?{ready:true,rows:[['Sample','Packaging',4,5,'Explained']]}:{ready:false,problems:['ERP still differs']},
 invSplitRegistered_:()=>({SnapshotID:'S2'}),invRows_:()=>[],invWsVersionMeta_:()=>({rawAt:'stamp'}),
 invCorpReadRaw_:()=>extra,
 INV_TANK_REPORT:{tab:'Tank',label:'tanks',read:()=>plan('tanks')},
 testPlan:plan,testLatest:cfg=>{assert(locked);return saved.get(cfg.label);},
 testStore:(cfg,sessionId,old,p,user)=>{
  assert(locked);assert.equal(sessionId,active);assert.equal(user.email,'admin@example.test');
  if(old?.fingerprint===p.fingerprint)return old;
  if(failStore===cfg.label)throw Error('Storage write failed');
  writes.push(cfg.label);
  const snapshot={snapshotId:cfg.label+'-'+writes.length,sessionId,loadedAt:'2026-12-01T11:00:00.000Z',
   summary:{[cfg.label]:p.rows.length},...p};
  saved.set(cfg.label,snapshot);return snapshot;
 },
 LockService:{getScriptLock:()=>({tryLock(){assert(!locked);locked=true;return true;},releaseLock(){assert(locked);locked=false;}})},
 invProductIndexSha256_:s=>crypto.createHash('sha256').update(s).digest('hex'),
 Utilities:{newBlob:(s,mime,name)=>({s,mime,name}),zip:(parts,name)=>({name,getBytes:()=>JSON.stringify(parts.map(p=>p.name))}),base64Encode:bytes=>Buffer.from(bytes).toString('base64')}
});
const files=['CorporateRawSnapshot','CorporateCogs','ExecutiveSummary','ExecutiveBarrelSnapshot','CorporateReport'];
vm.runInContext(files.map(p=>fs.readFileSync('src/'+p+'.gs','utf8')).join('\n'),ctx);
// Use the real exporter and the real Corporate planner, with fixture COGS inputs.
vm.runInContext("invExecutiveSummaryStateFrom_=globalThis.testExecutiveState; invCorpReadRaw_=globalThis.testRawReader; invCorpReadCogs_=globalThis.fixtureCogs; INV_BARREL_REPORT.read=()=>testPlan('barrels'); invLatestReportSnapshot_=testLatest; invStoreReviewedReportSnapshot_=testStore;",Object.assign(ctx,{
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
// Bulk recipe lines use their saved WG/PG vendor price before normalizing the output.
{
 const whiskey='Whiskey base (125 PF)',cream='Cream source (34 PF)',original='Cream original (40PF) (BT)';
 const newLinks=[
  ['v','bulk',whiskey,whiskey,0],['v','bulk',cream,cream,13.68],
  ['v','ingredients','taste1','Flavor one',85.8],['v','ingredients','taste2','Flavor two',190.65],
  ['v','ingredients','sweet','Sweetener',0.479]
 ];
 const recipes=rows('RecipeID RecipeName Status',[['orig',original,'Active']]);
 const recipeMembers=rows('RecipeID GroupID InternalSpiritType SortOrder',
  [['orig',1,whiskey,1],['orig',2,cream,1]]);
 const recipeGroups=rows('RecipeID GroupID QuantityPer100WG Method',[['orig',1,18.83,'PG'],['orig',2,60,'WG']]);
 const setup={...src,BMDV4VendorMaterials:rows('VendorID Category MaterialID MaterialName Price',newLinks),
  COGSPurchasingDetails:rows('MaterialKey Vendor',[[`BULKSOURCE|${encodeURIComponent(cream)}|WG`,'Supplier']]),
  LiquidRecipes:recipes,LiquidRecipeMembers:recipeMembers,LiquidRecipeGroups:recipeGroups,
  LiquidRecipeIngredients:rows('RecipeID RawMaterialId QuantityPer100WG UOM',
   [['orig','taste1',1.82,'Gallons'],['orig','taste2',1.13,'Gallons'],['orig','sweet',138.2,'Pounds']])};
 const confirmed=ctx.invCorpCogs_(setup);
 const near=(a,b)=>assert(Math.abs(a-b)<1e-9,`Expected ${a} ≈ ${b}`);
 near(confirmed.tankCost(original),31.4647075);
 near(confirmed.tankCost(cream),13.68/0.34);
 assert.equal(confirmed.tankCost(whiskey),0);
 const otherUnit={...setup,LiquidRecipeGroups:recipeGroups.map(g=>g.GroupID===2?{...g,QuantityPer100WG:20.4,Method:'PG'}:g)};
 near(ctx.invCorpCogs_(otherUnit).tankCost(original),31.4647075);
 const withPg={...setup,BMDV4VendorMaterials:[...setup.BMDV4VendorMaterials,...rows('VendorID Category MaterialID MaterialName Price',[
  ['v','bulk',cream+' (PG)',cream+' (PG)',50]
 ])]};
 const bothRateEngine=ctx.invCorpCogs_(withPg);
 near(bothRateEngine.tankCost(original),31.4647075); // WG quote first for WG ingredients.
 assert.equal(bothRateEngine.tankCost(cream),50); // The explicit PG price beats conversion for standalone stock.
 const unresolved={...setup,COGSPurchasingDetails:rows('MaterialKey Vendor',[[`BULKSOURCE|${encodeURIComponent(cream)}|WG`,'Missing vendor']])};
 assert.equal(ctx.invCorpCogs_(unresolved).tankCost(original),null);
 const mixedNoSelection={...setup,COGSPurchasingDetails:[],LiquidRecipes:[...recipes,{RecipeID:'other',RecipeName:'Other (80 PF)',Status:'Active'}],
  LiquidRecipeGroups:[...recipeGroups,{RecipeID:'other',GroupID:1,QuantityPer100WG:10,Method:'PG'}],
  LiquidRecipeMembers:[...recipeMembers,{RecipeID:'other',GroupID:1,InternalSpiritType:cream,SortOrder:1}]};
 assert.equal(ctx.invCorpCogs_(mixedNoSelection).tankCost(original),null); // No guessing a bare price across units.
}
const report={items:[
 {id:'fg',name:'Pickers',materialClass:'Finished Good',physical:2.5,teamsMatch:true,unit:'Case'},
 {id:'2',name:'Glass',materialClass:'Packaging',physical:5,teamsMatch:true,unit:'Each'},
 {id:'hidden',name:'ots - sample',materialClass:'Packaging',physical:null,teamsMatch:false,unit:'Each'},
 {id:'bl',name:'Flavor',materialClass:'Blending Ingredient',physical:0,teamsMatch:true,unit:'Gallons'}
],bothTeamsStarted:true,invalid:[],locationReadiness:{issues:0}};
const extra=[['1','Flavor','Blending Ingredient','Gallons',2],['1','Flavor','Blending Ingredient','Gallons',3],
 ['e','Boots','Fermentation Support','Each',2],['x','SCG - excluded','Barrels','Each',99],
 ['71494','Water','Blending Ingredient','Gallons',200],['water-bottle','Water Bottles','Fermentation Support','Each',2]];
const tanks=[['T-1',pine,50,70,35,''],['T-2',pine,50,70,35,''],['OTS - T-3',pine,90,70,63,''],['T-4','SCG Rum (70 PF)',100,70,70,'']];
const barrels=[['BarrelId','Name','OriginalPG','OwnerName','Extra'],
 ['a',62,'Bourbon','',['a','Own barrel',62,'','Preserved']],
 ['b',61,'Bourbon','',['b','SCG Sample',61,'','Excluded']]];
const sheets=ctx.invCorporateSheetRows_(report,extra,tanks,barrels,c);
const viewed=JSON.parse(JSON.stringify(sheets));
assert.deepEqual(viewed.map(x=>x.name),['Finished Goods','Dry and Raw Goods','Bulk Spirits','Barrels']);
assert.deepEqual(viewed.slice(0,2).map(sheet=>sheet.headers[3]),['Units','Units']);
assert.deepEqual(viewed[2].rows,[[pine,'PG',70,1.5]]);
assert(viewed[1].rows.some(r=>r[0]==='Flavor'&&r[3]===5&&r[4]===35));
assert(viewed[1].rows.some(r=>r[0]==='Boots'&&r[4]===null));
assert(!viewed[1].rows.some(r=>r[0]==='Water'));
assert(viewed[1].rows.some(r=>r[0]==='Water Bottles'));
assert.equal(ctx.invCorpItemExcluded_(71494,'Renamed bulk water'),true);
assert.equal(ctx.invCorpItemExcluded_('different-id','Water'),false);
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
const reviewFor=(label,tab)=>crypto.createHash('sha256').update(JSON.stringify([tab,active,saved.get(label)?.snapshotId||'',fingerprints[label]])).digest('hex');
const reviewed=()=>({sessionId:active,barrelReview:reviewFor('barrels','CorporateBarrelSnapshots'),tankReview:reviewFor('tanks','Tank')});
vm.runInContext("invWsSourceStamp_=v=>v",ctx);
assert.throws(()=>ctx.invExecutiveBarrelPlan_([['BarrelId','OriginalPG','InternalSpiritType','OwnerName','Timestamp','Name'],
 ['x',11,'Whiskey','','2026-12-01T12:00:00.000Z','']],'America/Chicago',true),/Missing Name/);
const download=input=>ctx.apiInventoryAdminDownloadCorporateReport(input);
assert.match(download({sessionId:active}).problems[0],/Preview both/);
assert.equal(calls,0);
const stale=reviewed();
fingerprints.tanks='tank-changed';
const staleResult=download(stale);
assert(staleResult.previewAgain);
assert.match(staleResult.problems[0],/tanks source or saved snapshot changed/);
assert.deepEqual(writes,[],'Both previews must verify before either source is saved');
assert.equal(calls,0);
ready=false;
assert.match(ctx.invCorporateInputs_(reviewed(),{includeExecutive:true}).problems[0],/ERP still differs/);
assert.deepEqual(writes,[],'An archive blocked by the Executive check does not save new snapshots');
const x=download(reviewed());
assert.equal(x.filename,'Corporate Inventory Report.xlsx');
assert.equal(x.mimeType,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
assert.deepEqual(writes,['barrels','tanks']);
assert.equal(x.barrelReceipt.snapshotId,saved.get('barrels').snapshotId);
assert.equal(x.tankReceipt.snapshotId,saved.get('tanks').snapshotId);
assert.equal(x.reviews.barrelReview,reviewed().barrelReview);
assert.equal(x.reviews.tankReview,reviewed().tankReview);
assert.equal(download({sessionId:active,...x.reviews}).filename,'Corporate Inventory Report.xlsx');
assert.deepEqual(writes,['barrels','tanks'],'Valid refreshed previews reuse matching dated copies');
ready=true;
const archived=ctx.invCorporateInputs_(reviewed(),{includeExecutive:true,captureArchive:({session,report:r,executive,tankSnapshot,barrelSnapshot,extras})=>{
 assert(locked);assert.equal(session.LatestWSSnapshotID,'S2');assert.equal(r,report);
 assert(executive.ready);assert.equal(tankSnapshot,saved.get('tanks'));
 assert.equal(barrelSnapshot,saved.get('barrels'));assert.equal(extras,extra);
 return ['captured'];
}});
assert.deepEqual(archived.archive,['captured']);
assert.equal(ctx.invCorporateWorkbook_(archived,'Archive file.xlsx').filename,'Archive file.xlsx');
fingerprints.barrels='barrels-replaced';fingerprints.tanks='tanks-replaced';
failStore='tanks';
const partial=download(reviewed());
assert(partial.previewAgain);
assert.match(partial.problems[0],/barrels snapshot was verified before the tanks save failed/);
assert.deepEqual(writes,['barrels','tanks','barrels']);
failStore='';
allow=false;
assert.throws(()=>download(reviewed()),/Administrator/);
allow=true;
const staleSession=reviewed();
shiftOnRead=true;
assert.throws(()=>download(staleSession),/active session/);
assert.equal(locked,false);
console.log('Corporate tabs, costs, raw extract, two reviewed previews, exact saved copies and stale guards passed');

// Drive the real rendered-page control flow with mock RPC responses.
{
 const html=fs.readFileSync('src/Index.html','utf8');
 const modal=html.slice(html.indexOf('id="view-corporate-report"'),html.indexOf('id="module-tools"'));
 assert(!modal.includes('Generate Both'));
 assert(!modal.includes('execBarrelLoad')&&!modal.includes('execTankLoad'));
 assert(modal.indexOf('id="execBarrelPreview"')<modal.indexOf('id="execTankPreview"'));
 assert(modal.indexOf('id="execTankPreview"')<modal.indexOf('id="downloadCorporate"'));
 const declarations=html.slice(html.indexOf('const reportInputs=['),html.indexOf('function reportFileDownload'));
 const exportCode=html.slice(html.indexOf('function corporateReportReviews()'),html.indexOf('let inventoryArchiveBusy='));
 const snapshots=html.slice(html.indexOf('function reportSnapshotDate('),html.indexOf('function showInventoryMenu('));
 const ui=new Function('el','activeSession','data','invRun','reportFileDownload',
  declarations+exportCode+snapshots+'\nreturn {open:()=>{for(const c of reportInputs)reportSnapshotOpen(c);corporateReportButtons();},preview:i=>reportSnapshotRequest(reportInputs[i],\'preview\'),generate:corporateReportRequest};');
 const nodes=new Map(),requests=[],downloads=[],session={id:'Current'};
 let resultForGenerate=null,previewFailure=false,delayedBarrel=null,delayBarrel=false;
 const b='a'.repeat(64),t='b'.repeat(64),b2='c'.repeat(64),t2='d'.repeat(64);
 const published='2026-12-01T12:00:00.000Z';
 const barrelReceipt={sourceAt:published,loadedAt:published,barrels:2},tankReceipt={sourceAt:published,loadedAt:published,tanks:3};
 const el=id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',disabled:true});return nodes.get(id);};
 const work=ui(el,()=>session,{user:{role:'administrator'}},()=>({
  withSuccessHandler(handler){this.success=handler;return this;},withFailureHandler(handler){this.error=handler;return this;},
  apiInventoryAdminExecutiveBarrels(){this.success(barrelReceipt);},
  apiInventoryAdminExecutiveTanks(){this.success(tankReceipt);},
  apiInventoryAdminPreviewExecutiveBarrels(){
   if(delayBarrel)delayedBarrel=this.success;
   else this.success({sourceAt:published,barrels:2,review:b});
  },
  apiInventoryAdminPreviewExecutiveTanks(){
   if(previewFailure)this.error(new Error('Tank source missing'));
   else this.success({sourceAt:published,tanks:3,occupiedTanks:2,review:t});
  },
  apiInventoryAdminDownloadCorporateReport(input){requests.push(input);this.success(resultForGenerate);}
 }),x=>downloads.push(x));
 const button=el('downloadCorporate');
 work.open();assert(button.disabled,'Already-saved copies do not constitute this session preview');
 work.preview(0);assert(button.disabled);
 previewFailure=true;work.preview(1);assert(button.disabled);
 assert.match(el('execTankStatus').textContent,/Tank source missing/);
 previewFailure=false;work.preview(1);assert(!button.disabled);
 resultForGenerate={ready:true,reviews:{barrelReview:b2,tankReview:t2},barrelReceipt,tankReceipt};
 work.generate();
 assert.deepEqual(requests.at(-1),{sessionId:'Current',barrelReview:b,tankReview:t});
 assert.equal(downloads.length,1);assert(!button.disabled);
 resultForGenerate={ready:false,previewAgain:true,problems:['The sources changed. Preview both again.']};
 work.generate();
 assert.deepEqual(requests.at(-1),{sessionId:'Current',barrelReview:b2,tankReview:t2});
 assert(button.disabled);assert.equal(downloads.length,1);
 assert.match(el('execBarrelStatus').textContent,/Preview this snapshot again/);
 delayBarrel=true;work.preview(0);
 session.id='Another';work.open();
 delayedBarrel({sourceAt:published,barrels:2,review:b});
 work.preview(1);assert(button.disabled,'Old-session preview responses are discarded');
 work.generate();assert.equal(requests.length,2,'Disabled generation does not submit an RPC');
 console.log('Corporate preview controls require both successful current-session reviews and discard stale responses');
}
