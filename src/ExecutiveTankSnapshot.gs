/** Tank and bulk-spirit input: one dated feed, not two quantities to add together. */
const INV_EXEC_TANK_SOURCE='1j0V6hyNx9AtvWWK_vDdNGQbTcqh1N-lyVFXzYtJFb9o';
const INV_EXEC_TANK_FIELDS=['Tank Name','Internal Spirit Type','WG','PF','PG','Owner','Timestamp'];

function invExecutiveTankPlan_(grid,zone){
 const header=grid[0]?.map(v=>String(v).trim())||[];
 const indexes=INV_EXEC_TANK_FIELDS.map(name=>{
  if(header.filter(v=>v===name).length!==1)throw Error('Missing or duplicate tanks source column: '+name);
  return header.indexOf(name);
 });
 const rows=[],seen=new Set(),dates=new Set(),clean=v=>String(v??'').trim();
 for(let i=1;i<grid.length;i++){
  if(grid[i].every(v=>v===''||v==null))continue;
  const [name,type,wg,pf,pg,owner,timestamp]=indexes.map(j=>grid[i][j]);
  const key=clean(name),kind=clean(type),occupied=wg>0||pg>0;
  if(!key||seen.has(key.toUpperCase()))throw Error('Missing or duplicate Tank Name at source row '+(i+1)+'.');
  if(![wg,pf,pg].every(v=>Number.isFinite(v)&&v>=0)||occupied&&!kind)
   throw Error('Invalid tank quantity, proof or spirit type at source row '+(i+1)+'.');
  const stamp=invReportSnapshotStamp_(timestamp,zone);
  if(!stamp)throw Error('Missing or invalid tank timestamp at source row '+(i+1)+'.');
  seen.add(key.toUpperCase());dates.add(stamp);
  rows.push([key,kind,wg,pf,pg,clean(owner)]);
 }
 if(!rows.length||dates.size!==1)throw Error('The tanks feed must contain one complete, dated snapshot.');
 rows.sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
 return invPackReportSnapshot_([...dates][0],rows,invExecutiveTankSummary_(rows));
}

function invExecutiveTankSummary_(rows){
 const out={tanks:rows.length,occupiedTanks:0,blankOwners:0,totalWG:0,totalPG:0,blankOwnerPG:0};
 for(const [,,wg,,pg,owner] of rows){
  out.totalWG+=wg;out.totalPG+=pg;
  if(wg>0||pg>0){
   out.occupiedTanks++;
   if(!owner){out.blankOwners++;out.blankOwnerPG+=pg;}
  }
 }
 return out;
}

function invReadExecutiveTankSource_(){
 const book=SpreadsheetApp.openById(INV_EXEC_TANK_SOURCE),sheet=book.getSheetByName('PasteLiveData');
 if(!sheet)throw Error('Tanks Inventory LIVE / PasteLiveData is unavailable.');
 const n=sheet.getLastRow(),w=sheet.getLastColumn();
 if(n<2||n>4801||w<7||w>100)throw Error('Unexpected size of the tanks source.');
 return invExecutiveTankPlan_(sheet.getRange(1,1,n,w).getValues(),book.getSpreadsheetTimeZone());
}

const INV_TANK_REPORT={tab:'ExecutiveTankSnapshots',label:'tanks',read:invReadExecutiveTankSource_,summarize:invExecutiveTankSummary_};
function apiInventoryAdminExecutiveTanks(input){return invAdminReportSnapshot_(INV_TANK_REPORT,input);}
function apiInventoryAdminPreviewExecutiveTanks(input){return invAdminPreviewReportSnapshot_(INV_TANK_REPORT,input);}
function apiInventoryAdminLoadExecutiveTanks(input){return invAdminLoadReportSnapshot_(INV_TANK_REPORT,input);}
