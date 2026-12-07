/** Administrator-only export into the approved Inventory archive. No changes to WS. */
const INV_REPORT_ARCHIVE_ROOT='17EObaGZpouUJLVza8Viewf9ORSlxJdpG';
const INV_ARCHIVE_MONTH_NAMES=['January','February','March','April','May','June','July','August','September','October','November','December'];
const INV_ARCHIVE_SCHEMA='inventory-recovery-v1';

function invArchivePeriod_(input){
 const value=input?.period;
 if(typeof value!=='string'||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(value))
  throw Error('Select the inventory month and year before archiving.');
 const [year,month]=value.split('-');
 return {value,year,month,label:INV_ARCHIVE_MONTH_NAMES[Number(month)-1]+'-'+year};
}
function invArchiveScopeTab_(name,headers,rows){
 return {name,headers,rows:rows.map(r=>headers.map(h=>r[h]??''))};
}
function invCaptureInventoryArchive_(period,actor){
 return ({session,report,executive,tankSnapshot,barrelSnapshot,extras})=>{
  const id=String(session.SessionID),inSession=r=>String(r.SessionID)===id;
  const snapshots=new Set([report.originalSnapshotId,report.snapshotId]);
  const register=invRows_('WSSnapshots').filter(r=>inSession(r)&&
   (snapshots.has(String(r.SnapshotID))||String(r.SnapshotID)===String(session.CatalogSnapshotID)));
  const balances=invRows_('WSRows').filter(r=>snapshots.has(String(r.SnapshotID)));
  const reviewPrefix=JSON.stringify([id,report.originalSnapshotId]).slice(0,-1)+',';
  const reviews=invErpReviewRows_(invErpReviewSheet_()).filter(row=>String(row[0]).startsWith(reviewPrefix));
  const journal=invPalletJournalRows_().filter(inSession);
  const tab=(name,rows,headers=INV_HEADERS[name])=>invArchiveScopeTab_(name,headers,rows);
  const titles=['Key','Value'],manifest=[
   ['Archive schema',INV_ARCHIVE_SCHEMA],['Inventory period',period.value],['Session ID',id],['Session name',String(session.Notes??'')],
   ['Captured at (UTC)',new Date().toISOString()],['Captured by',actor],
   ['Product Index snapshot',String(session.CatalogSnapshotID??'')],['WS Baseline snapshot',report.originalSnapshotId],
   ['Latest WS snapshot',report.snapshotId],['OTS excluded for session',invSessionOtsExcluded_(id)],
   ['Permanently excluded WS item IDs','80439'],
   ['Tanks snapshot',tankSnapshot.snapshotId],['Tanks source timestamp',tankSnapshot.sourceAt],
   ['Tanks loaded at',tankSnapshot.loadedAt],['Tanks SHA256',tankSnapshot.fingerprint],
   ['Barrels snapshot',barrelSnapshot.snapshotId],['Barrels source timestamp',barrelSnapshot.sourceAt],
   ['Barrels loaded at',barrelSnapshot.loadedAt],['Barrels SHA256',barrelSnapshot.fingerprint],
   ['Recovery scope','Session data and linked report inputs. Account permissions, credentials, and unrelated sessions are not included.'],
   ['Long text','Join numbered Parts on Long Cell Values by sheet, row and column to restore marked cells.']
  ];
  return [
   {name:'Manifest',headers:titles,rows:manifest},
   tab('InventorySessions',[session],[...INV_HEADERS.InventorySessions,...INV_SPLIT_SESSION_HEADERS]),
   tab('ProductIndex',invSessionProductRows_(session)),
   tab('Locations',invRows_('Locations')),
   tab('CountEntries',invRows_('CountEntries').filter(inSession)),
   tab('CountEntryAudit',invRows_('CountEntryAudit').filter(inSession)),
   tab('PalletSubmissionJournal',journal,INV_PALLET_JOURNAL_HEADERS),
   tab('WSSnapshots',register),
   tab('WS Baseline',balances.filter(r=>String(r.SnapshotID)===report.originalSnapshotId),INV_HEADERS.WSRows),
   tab('Latest WS Snapshot',balances.filter(r=>String(r.SnapshotID)===report.snapshotId),INV_HEADERS.WSRows),
   {name:'ERP Status and Notes',headers:INV_ERP_REVIEW_HEADERS,rows:reviews},
   {name:'Executive Summary',headers:INV_EXEC_SUMMARY_COLUMNS,rows:executive.rows},
   {name:'Corporate Raw Balances',headers:['WSItemID','Item Name','Class of Material','UOM','Quantity'],rows:extras},
   {name:'Tanks Snapshot',headers:INV_EXEC_TANK_FIELDS,rows:tankSnapshot.rows.map(row=>[...row,tankSnapshot.sourceAt])},
   {name:'Barrels Snapshot',headers:barrelSnapshot.rows[0],rows:barrelSnapshot.rows.slice(1).map(row=>row[4])}
  ];
 };
}
function invInventoryBackupParts_(captured,corporateTabs){
 const costs=[];
 for(const sheet of corporateTabs){
  if(!Number.isInteger(sheet.costColumn))continue;
  for(const row of sheet.rows)costs.push(sheet.name==='Bulk Spirits'
   ? [sheet.name,row[0],'Bulk Spirits',row[1],row[2],row[sheet.costColumn]]
   : [sheet.name,row[0],row[1],row[2],row[3],row[sheet.costColumn]]);
 }
 const long=[],tabs=[...captured,{name:'Corporate Costs Used',
  headers:['Report Tab','Item or Spirit Type','Class','UOM','Units','Unit Cost'],rows:costs}];
 const clean=tabs.map(sheet=>({...sheet,rows:sheet.rows.map((row,i)=>row.map((value,j)=>{
  const v=value instanceof Date?value.toISOString():value;
  if(typeof v!=='string'||v.length<=30000)return v;
  const chars=Array.from(v),col=invExcelColumn_(j);
  for(let off=0,part=1;off<chars.length;off+=12000,part++)
   long.push([sheet.name,i+2,col,part,chars.slice(off,off+12000).join('')]);
  return '[See Long Cell Values]';
 }))}));
 if(long.length)clean.push({name:'Long Cell Values',headers:['Sheet','Row','Column','Part','Value'],rows:long});
 return invInventoryXlsxParts_(clean);
}

function invArchiveDriveAudience_(folder,parentAudience){
 if(folder.getSharingAccess()!==DriveApp.Access.PRIVATE)
  throw Error('The Drive archive folder has link or domain sharing. Use the approved restricted archive folder.');
 const members=[folder.getOwner(),...folder.getEditors(),...folder.getViewers()];
 if(members.some(m=>!String(m?.getEmail()||'').trim()))
  throw Error('The Drive archive folder audience could not be verified.');
 const audience=new Set(members.map(member=>member.getEmail().trim().toLowerCase()));
 if(parentAudience&&[...audience].some(email=>!parentAudience.has(email)))
  throw Error('The year or month folder is shared with someone outside the Inventory archive audience.');
 return audience;
}
function invArchiveFolderChild_(parent,name){
 const matches=parent.getFoldersByName(name);
 if(!matches.hasNext()){
  if(parent.getFilesByName(name).hasNext())throw Error('A file named '+name+' already exists where an archive folder is needed.');
  return parent.createFolder(name);
 }
 const folder=matches.next();
 if(matches.hasNext())throw Error('More than one archive folder is named '+name+'. Resolve the duplicates before saving.');
 return folder;
}
function invArchiveDriveRoot_(){
 const root=DriveApp.getFolderById(INV_REPORT_ARCHIVE_ROOT);
 return {root,audience:invArchiveDriveAudience_(root)};
}
function invArchiveDriveNames_(folder,label){
 for(let n=1;n<=100;n++){
  const version=n===1?'':' (v'+n+')',prefix='Inventory Log '+label;
  const names=[prefix+' JP'+version+'.xlsx',prefix+' WS'+version+'.xlsx',prefix+version+'.xlsx'];
  if(names.every(name=>!folder.getFilesByName(name).hasNext()))return names;
 }
 throw Error('Too many archive versions exist for '+label+'.');
}
function invArchiveSaveDrive_(period,blobs){
 if(blobs.length!==3)throw Error('All three workbooks are required before saving.');
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(10000))throw Error('Inventory is busy. Try saving the archive again shortly.');
 const created=[];
 try{
  const {root,audience}=invArchiveDriveRoot_();
  const year=invArchiveFolderChild_(root,period.year);
  const yearAudience=invArchiveDriveAudience_(year,audience);
  const month=invArchiveFolderChild_(year,period.month);
  invArchiveDriveAudience_(month,yearAudience);
  const names=invArchiveDriveNames_(month,period.label),files=[];
  try{
   for(let i=0;i<names.length;i++){
    const blob=blobs[i].setContentType(INV_EXEC_XLSX_MIME).setName(names[i]),size=blob.getBytes().length;
    if(!size)throw Error('An export workbook is empty.');
    const file=month.createFile(blob);
    created.push(file);
    const id=file.getId(),url=file.getUrl();
    if(!id||!url||file.getName()!==names[i]||file.getSize()!==size)throw Error('The new file did not verify.');
    files.push({id,url,name:names[i]});
   }
  }catch(e){
   let rollbackFailed=false;
   for(const file of created)try{file.setTrashed(true);if(!file.isTrashed())rollbackFailed=true;}catch(_){rollbackFailed=true;}
   if(rollbackFailed)throw Error('Archive incomplete. Check the destination for partial new files before retrying. Existing exports were not replaced.');
   throw Error('The three-file archive could not be saved. Any files created in this attempt were removed. '+(e.message||e));
  }
  return {folderUrl:month.getUrl(),files};
 }finally{lock.releaseLock();}
}
// The deployer can run this from the Apps Script editor for a one-time Drive grant.
function authorizeInventoryReportArchive(){
 invRequireAdmin_();
 invArchiveDriveRoot_();
 return {ok:true};
}
function apiInventoryAdminArchiveReports(input){
 const admin=invRequireAdmin_(),period=invArchivePeriod_(input);
 // Confirm Drive permission before saving any reviewed input snapshots.
 try{invArchiveDriveRoot_();}catch(e){
  throw Error('Cannot access the approved Drive archive. The deploying account may need to authorize Drive access. '+(e.message||e));
 }
 const state=invCorporateInputs_(input,{includeExecutive:true,captureArchive:invCaptureInventoryArchive_(period,admin.email)});
 if(!state.ready)return state;
 try{
  const corporate=invCorporateWorkbook_(state);
  const executive=invInventoryExcelBlob_(invExecutiveSummaryXlsxParts_(state.executive.rows),'Executive Inventory Summary.xlsx');
  const backup=invInventoryExcelBlob_(invInventoryBackupParts_(state.archive,corporate.tabs),'Inventory Recovery.xlsx');
  return {ready:true,period:period.value,reviews:state.reviews,tankReceipt:invReportSnapshotReceipt_(state.tankSnapshot),
   barrelReceipt:invReportSnapshotReceipt_(state.barrelSnapshot),...invArchiveSaveDrive_(period,[executive,corporate.blob,backup])};
 }catch(error){
  return {ready:false,problems:[error?.message||String(error)],reviews:state.reviews};
 }
}
