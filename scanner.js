'use strict';
const SCAN_PROTOCOL='bmd-inventory-live-scan-v1';
function parseScannerRequest(hash){
 const p=new URLSearchParams(String(hash).replace(/^#/,'')),nonce=p.get('nonce'),target=p.get('target');
 let origin;
 try{origin=new URL(p.get('origin'));}catch(_){return null;}
 if(origin.origin!==p.get('origin')||origin.protocol!=='https:'||origin.port||
   !/^(script\.google\.com|script\.googleusercontent\.com|[a-z0-9-]+-script\.googleusercontent\.com)$/.test(origin.hostname)||
   !/^[A-Za-z0-9_-]{24,80}$/.test(nonce||'')||!['location','product'].includes(target))return null;
 return {origin:origin.origin,nonce,target};
}
function scannerFrameReader(z){
 const reader=new z.MultiFormatReader();
 const hints=new Map([[z.DecodeHintType.POSSIBLE_FORMATS,[
  'QR_CODE','DATA_MATRIX','CODE_128','ITF','CODE_39','CODE_93','EAN_13','EAN_8','UPC_A','UPC_E','PDF_417','AZTEC'
 ].map(k=>z.BarcodeFormat[k]).filter(v=>v!==undefined)]]);
 return (data,tryHarder)=>{
  hints.set(z.DecodeHintType.TRY_HARDER,!!tryHarder);
  const {width,height}=data,gray=new Uint8ClampedArray(width*height);
  for(let i=0,j=0;i<gray.length;i++,j+=4)gray[i]=(data.data[j]+2*data.data[j+1]+data.data[j+2])>>2;
  const source=new z.RGBLuminanceSource(gray,width,height);
  try{return reader.decode(new z.BinaryBitmap(new z.HybridBinarizer(source)),hints).getText();}catch(_){return '';}
 };
}
function scannerReplyMatches(event,opener,request){
 return event.source===opener&&event.origin===request.origin&&event.data?.protocol===SCAN_PROTOCOL&&event.data.nonce===request.nonce;
}
function startInventoryScanner(){
 const el=id=>document.getElementById(id),status=el('status'),start=el('start'),back=el('back'),video=el('camera');
 const opener=window.opener,req=parseScannerRequest(location.hash);
 if(!req||!opener)return;
 history.replaceState(null,'',location.pathname);
 el('heading').textContent=req.target==='location'?'Scan location':'Scan product';
 back.hidden=false;
 let stream=null,timer=null,ackTimer=null,generation=0,running=false,waiting=false,last='',stable=0,rejected='',frameNo=0;
 const ping=(type,data={})=>{try{opener.postMessage({protocol:SCAN_PROTOCOL,nonce:req.nonce,type,...data},req.origin);}catch(_){}};
 const stop=()=>{
  generation++;running=false;waiting=false;clearTimeout(timer);clearTimeout(ackTimer);
  for(const track of stream?.getTracks()||[])track.stop();
  stream=null;video.srcObject=null;el('preview').hidden=true;
 };
 const leave=()=>{stop();try{opener.focus();}catch(_){}window.close();};
 function failed(message){stop();status.textContent=message;start.hidden=false;}
 back.addEventListener('click',()=>{ping('cancel');leave();});
 window.addEventListener('pagehide',stop);
 window.addEventListener('message',event=>{
  if(!scannerReplyMatches(event,opener,req)||!waiting)return;
  if(event.data.type==='accepted'){status.textContent='Barcode found. Returning to Counts…';leave();}
  if(event.data.type==='rejected'){
   clearTimeout(ackTimer);waiting=false;rejected=last;last='';stable=0;
   status.textContent='That code is not recognized in Counts. Point at a different label.';
  }
 });
 async function begin(){
  if(running||stream)return;
  if(!navigator.mediaDevices?.getUserMedia||!globalThis.ZXing){failed('Live scanning is not available in this browser. Return to Counts and use Photo scan.');return;}
  const current=++generation;
  start.hidden=true;status.textContent='Allow camera access if prompted…';running=true;
  try{
   const opened=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}}});
   if(current!==generation){opened.getTracks().forEach(t=>t.stop());return;}
   stream=opened;video.srcObject=stream;el('preview').hidden=false;await video.play();
   if(current!==generation)return;
   status.textContent='Point the camera at one barcode or QR code.';
   const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
   if(!ctx)throw Error('Canvas unavailable');
   const read=scannerFrameReader(globalThis.ZXing);
   function loop(){
    if(!running||current!==generation)return;
    if(!waiting&&video.videoWidth&&video.videoHeight){
     const w=video.videoWidth,h=video.videoHeight;
     const crop=(++frameNo%4)!==0, sw=crop?Math.round(w*.83):w,sh=crop?Math.round(h*.60):h;
     const ratio=Math.min(1,1000/Math.max(sw,sh));
     const dw=Math.max(1,Math.round(sw*ratio)),dh=Math.max(1,Math.round(sh*ratio));
     const rotate=frameNo%8===0;
     canvas.width=rotate?dh:dw;canvas.height=rotate?dw:dh;
     if(rotate){ctx.translate(dh,0);ctx.rotate(Math.PI/2);}
     ctx.drawImage(video,(w-sw)/2,(h-sh)/2,sw,sh,0,0,dw,dh);
     const value=read(ctx.getImageData(0,0,canvas.width,canvas.height),!crop).trim();
     if(value&&value.length<=512&&value!==rejected){
      stable=value===last?stable+1:1;last=value;
      if(stable>=2){
       waiting=true;status.textContent='Barcode found. Checking with Counts…';ping('result',{value});
       ackTimer=setTimeout(()=>failed('Counts did not respond. Return to Counts and try again or use Photo scan.'),4500);
      }
     }else if(!value){last='';stable=0;}
    }
    timer=setTimeout(loop,110);
   }
   loop();
  }catch(e){
   if(current===generation)failed(e?.name==='NotAllowedError'?'Camera access was not allowed. Allow it and try again, or return to Counts and use Photo scan.':'Could not start the camera. Try again or use Photo scan in Counts.');
  }
 }
 start.addEventListener('click',begin);
 begin();
}
if(typeof document!=='undefined')startInventoryScanner();
