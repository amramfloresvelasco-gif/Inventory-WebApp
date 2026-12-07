/** Additional WS classes not represented by a physical count in Reconciliation. */
const INV_CORP_RAW_TAB='CorporateRawSnapshot';
const INV_CORP_RAW_HEADERS=['SnapshotID','SessionID','SourceAt','SHA256','JSON'];
function invCorpClass_(value){
 const k=String(value??'').toLowerCase().replace(/[^a-z]/g,'');
 return ({finishedgood:'Finished Goods',finishedgoods:'Finished Goods',packaging:'Packaging',
  blendingingredient:'Blending Ingredient',blendingingredients:'Blending Ingredient',barrel:'Barrels',barrels:'Barrels',
  fermentationsupport:'Fermentation Support',fermentation:'Fermentation'})[k]||'';
}
function invCorpExcluded_(name){return /(^|[^a-z0-9])(OTS|SCG)(?=$|[^a-z0-9])/i.test(String(name??''));}

function invCorpRawSource_(raw){
 const rows=[],seen=new Set();
 for(const r of raw){
  const cls=invCorpClass_(r.ClassOfMaterial);
  if(!cls||cls==='Packaging'||cls==='Finished Goods'||invCorpExcluded_(r.MaterialName))continue;
  const [id,name,uom,key]=[r.RawMaterialId,r.MaterialName,r.UnitOfMeasure,r.Id].map(v=>String(v??'').trim());
  const n=r.Units===''||r.Units==null?NaN:Number(r.Units);
  if(!id||!name||!uom||!key||seen.has(key)||!Number.isFinite(n)||n<0)
   return {error:'Corporate raw materials contain a missing ID, duplicate balance key, or invalid quantity/UOM.',rows:[]};
  seen.add(key);rows.push([id,name,cls,uom,n]);
 }
 return {rows:rows.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))),error:''};
}
function invCorpRawSheet_(create){
 const db=SpreadsheetApp.openById(INV_DB_ID);let sheet=db.getSheetByName(INV_CORP_RAW_TAB);
 if(!sheet&&create){
  sheet=db.insertSheet(INV_CORP_RAW_TAB);
  sheet.getRange(1,1,1,INV_CORP_RAW_HEADERS.length).setValues([INV_CORP_RAW_HEADERS]);
 }
 if(sheet&&sheet.getRange(1,1,1,5).getDisplayValues()[0].join('|')!==INV_CORP_RAW_HEADERS.join('|'))
  throw Error('Unexpected Corporate Raw Snapshot headers.');
 return sheet;
}
function invCorpStoreRaw_(id,sid,at,raw){
 if(raw.error)return {rawError:raw.error};
 // Chunks retain every eligible row without a per-cell JSON size problem.
 const packed=invPackReportSnapshot_(at,raw.rows,null,160);
 const chunks=packed.chunks.length?packed.chunks:['[]'];
 const sha=invProductIndexSha256_(JSON.stringify([at,chunks]));
 const sheet=invCorpRawSheet_(true),start=sheet.getLastRow()+1;
 invWriteConnectedValues_(sheet,start,chunks.map(c=>[id,sid,at,sha,c]),[[1,4]]);
 return {rawStart:start,rawChunks:chunks.length,rawSha:sha};
}
function invCorpReadRaw_(id,sid,meta){
 if(meta?.rawError)throw Error(meta.rawError);
 if(!Number.isInteger(meta?.rawStart)||meta.rawStart<2||!Number.isInteger(meta.rawChunks)||meta.rawChunks<1||meta.rawChunks>160)
  throw Error('Reload Latest WS Snapshot to capture the additional Corporate raw material classes.');
 const sheet=invCorpRawSheet_(false);
 if(!sheet)throw Error('Corporate raw material snapshot was not found.');
 const grid=sheet.getRange(meta.rawStart,1,meta.rawChunks,5).getValues();
 if(grid.some(r=>String(r[0])!==id||String(r[1])!==sid||String(r[2])!==meta.rawAt||String(r[3])!==meta.rawSha)
   ||invProductIndexSha256_(JSON.stringify([meta.rawAt,grid.map(r=>r[4])]))!==meta.rawSha)
  throw Error('Corporate raw material snapshot could not be verified. Reload Latest WS Snapshot.');
 return grid.flatMap(r=>JSON.parse(r[4]));
}
