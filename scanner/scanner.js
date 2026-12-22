'use strict';
const SCAN_PROTOCOL='bmd-inventory-live-scan-v1';
function parseScannerRequest(hash){
 const p=new URLSearchParams(String(hash).replace(/^#/,'')),nonce=p.get('nonce'),target=p.get('target'),flow=p.get('flow');
 let origin;
 try{origin=new URL(p.get('origin'));}catch(_){return null;}
 if(origin.origin!==p.get('origin')||origin.protocol!=='https:'||origin.port||
   !/^(script\.google\.com|script\.googleusercontent\.com|[a-z0-9-]+-script\.googleusercontent\.com)$/.test(origin.hostname)||
   !/^[A-Za-z0-9_-]{24,80}$/.test(nonce||'')||!['location','product'].includes(target))return null;
 if(flow&&!['continuous','wait'].includes(flow))return null;
 return {origin:origin.origin,nonce,target,...(flow?{flow}:{})};
}
// Compensate for a shadow crossing a 1-D barcode. Estimate paper brightness
// from the brighter pixels on each side of a bar, taking the darker envelope
// at hard shadow edges. Monotonic queues keep this O(width*height).
function scannerNormalizeLighting(gray,width,height,radius){
 const corrected=new Uint8ClampedArray(gray.length),right=new Uint8Array(width);
 const queue=new Int32Array(width);
 for(let y=0;y<height;y++){
  const offset=y*width;
  let head=0,tail=0;
  for(let x=width-1;x>=0;x--){
   while(head<tail&&queue[head]>x+radius)head++;
   const v=gray[offset+x];
   while(head<tail&&gray[offset+queue[tail-1]]<=v)tail--;
   queue[tail++]=x;right[x]=gray[offset+queue[head]];
  }
  head=0;tail=0;
  for(let x=0;x<width;x++){
   while(head<tail&&queue[head]<x-radius)head++;
   const v=gray[offset+x];
   while(head<tail&&gray[offset+queue[tail-1]]<=v)tail--;
   queue[tail++]=x;
   const paper=Math.min(gray[offset+queue[head]],right[x]);
   // Do not amplify nearly black sensor noise. White quiet zones stay white.
   corrected[offset+x]=Math.min(255,Math.round(v*255/Math.max(20,paper)));
  }
 }
 return corrected;
}
function scannerFrameReader(z){
 const reader=new z.MultiFormatReader(),shadowReader=new z.MultiFormatReader();
 const hints=new Map([[z.DecodeHintType.POSSIBLE_FORMATS,[
  'QR_CODE','DATA_MATRIX','CODE_128','ITF','CODE_39','CODE_93','EAN_13','EAN_8','UPC_A','UPC_E','PDF_417','AZTEC'
 ].map(k=>z.BarcodeFormat[k]).filter(v=>v!==undefined)]]);
 return (data,tryHarder)=>{
  hints.set(z.DecodeHintType.TRY_HARDER,!!tryHarder);
  const {width,height}=data,gray=new Uint8ClampedArray(width*height);
  for(let i=0,j=0;i<gray.length;i++,j+=4)gray[i]=(data.data[j]+2*data.data[j+1]+data.data[j+2])>>2;
  const decode=(engine,pixels,options)=>{
   const source=new z.RGBLuminanceSource(pixels,width,height);
   try{return engine.decode(new z.BinaryBitmap(new z.HybridBinarizer(source)),options).getText();}catch(_){return '';}
  };
  const raw=decode(reader,gray,hints);
  if(raw)return raw; // No correction work on ordinary successful frames.
  // Only the one-dimensional symbologies need this directional lighting
  // correction. QR and other 2-D codes retain the original decoder path.
  const corrected=scannerNormalizeLighting(gray,width,height,Math.max(12,Math.min(48,Math.round(width/22))));
  const shadowHints=new Map([[z.DecodeHintType.POSSIBLE_FORMATS,[
   'CODE_128','ITF','CODE_39','CODE_93','EAN_13','EAN_8','UPC_A','UPC_E'
  ].map(k=>z.BarcodeFormat[k]).filter(v=>v!==undefined)],[z.DecodeHintType.TRY_HARDER,!!tryHarder]]);
  return decode(shadowReader,corrected,shadowHints);
 };
}
// Keep the straight-on fast path while covering every orientation modulo 180°.
const SCANNER_ANGLES=[0,90,0,45,-45,0,15,-15,0,75,-75,0,30,-30,0,60,-60];
function scannerFramePlan(frame){
 return {angle:SCANNER_ANGLES[(frame-1)%SCANNER_ANGLES.length],crop:frame%4!==0};
}
function scannerFrameImage(canvas,ctx,video,plan){
 const w=video.videoWidth,h=video.videoHeight;
 const sw=plan.crop?Math.round(w*.83):w,sh=plan.crop?Math.round(h*.60):h;
 const rad=plan.angle*Math.PI/180,cos=Math.abs(Math.cos(rad)),sin=Math.abs(Math.sin(rad));
 const rotatedW=cos*sw+sin*sh,rotatedH=sin*sw+cos*sh;
 const ratio=Math.min(1,1000/Math.max(rotatedW,rotatedH));
 const dw=Math.max(1,Math.round(sw*ratio)),dh=Math.max(1,Math.round(sh*ratio));
 canvas.width=Math.max(1,Math.ceil(cos*dw+sin*dh-1e-8));
 canvas.height=Math.max(1,Math.ceil(sin*dw+cos*dh-1e-8));
 ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
 ctx.translate(canvas.width/2,canvas.height/2);
 if(rad)ctx.rotate(rad);
 ctx.drawImage(video,(w-sw)/2,(h-sh)/2,sw,sh,-dw/2,-dh/2,dw,dh);
 return ctx.getImageData(0,0,canvas.width,canvas.height);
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
 let stream=null,timer=null,ackTimer=null,generation=0,running=false,waiting=false,last='',stable=0,rejected='',frameNo=0,lastAt=0;
 let authorized=req.flow!=='wait',audio=null,returnTimer=null,flashTimer=null;
 const Audio=globalThis.AudioContext||globalThis.webkitAudioContext;
 const canVibrate=typeof navigator.vibrate==='function';
 function armFeedback(){
  try{
   if(Audio){
    audio??=new Audio();
    if(audio.state!=='running')audio.resume().catch(()=>{});
   }
  }catch(_){}
 }
 function flashGuide(state,duration){
  const indicator=el('preview').classList;
  clearTimeout(flashTimer);
  indicator?.remove('scan-accepted','scan-rejected');
  indicator?.add(state);
  flashTimer=setTimeout(()=>indicator?.remove(state),duration);
 }
 function cueAccepted(skipSound){
  flashGuide('scan-accepted',320);
  let playing=false,pulsing=false;
  try{if(canVibrate)pulsing=navigator.vibrate(70)===true;}catch(_){}
  try{
   if(!skipSound&&audio?.state==='running'){
    const now=audio.currentTime,tone=audio.createOscillator(),volume=audio.createGain();
    tone.frequency.value=1050;volume.gain.setValueAtTime(.12,now);
    volume.gain.exponentialRampToValueAtTime(.001,now+.1);
    tone.connect(volume);volume.connect(audio.destination);tone.start(now);tone.stop(now+.11);playing=true;
   }
  }catch(_){}
  return playing||pulsing;
 }
 armFeedback();
 function displayLocation(value){
  if(typeof value!=='string'||!value||value.length>200)return;
  const banner=el('locationBanner');banner.textContent='Location set: '+value;banner.hidden=false;
 }
 function scanPrompt(){return req.target==='location'?'Point the camera at the location barcode.':'Point the camera at the product barcode.';}
 const ping=(type,data={})=>{try{opener.postMessage({protocol:SCAN_PROTOCOL,nonce:req.nonce,type,...data},req.origin);}catch(_){}};
 const stop=()=>{
  generation++;running=false;waiting=false;clearTimeout(timer);clearTimeout(ackTimer);
  for(const track of stream?.getTracks()||[])track.stop();
  stream=null;video.srcObject=null;el('preview').hidden=true;
 };
 const leave=()=>{clearTimeout(returnTimer);clearTimeout(flashTimer);stop();try{opener.focus();}catch(_){}window.close();};
 function failed(message){stop();status.textContent=message;start.hidden=false;}
 back.addEventListener('click',()=>{ping('cancel');leave();});
 window.addEventListener('pagehide',()=>{clearTimeout(returnTimer);clearTimeout(flashTimer);stop();});
 window.addEventListener('message',event=>{
  if(!scannerReplyMatches(event,opener,req))return;
  if(event.data.type==='start'&&!authorized&&req.flow==='wait'){
   authorized=true;displayLocation(event.data.location);begin();return;
  }
  if(!waiting)return;
  if(event.data.type==='next-product'&&req.target==='location'){
   clearTimeout(ackTimer);waiting=false;rejected=last;last='';stable=0;req.target='product';
   el('heading').textContent='Scan first item';displayLocation(event.data.location);
   status.textContent=scanPrompt();cueAccepted(event.data.soundFallback===true);return;
  }
  if(event.data.type==='accepted'){
   status.textContent='Barcode found. Returning to Counts…';stop();
   if(cueAccepted(event.data.soundFallback===true))returnTimer=setTimeout(leave,150);
   else leave();
  }
  if(event.data.type==='rejected'){
   clearTimeout(ackTimer);waiting=false;rejected=last;last='';stable=0;
   status.textContent='That code is not recognized in Counts. Point at a different label.';
   flashGuide('scan-rejected',900);
  }
 });
 async function begin(){
  if(!authorized||running||stream)return;
  if(!navigator.mediaDevices?.getUserMedia||!globalThis.ZXing){failed('Live scanning is not available in this browser. Return to Counts and use Photo scan.');return;}
  const current=++generation;
  start.hidden=true;status.textContent='Allow camera access if prompted…';running=true;
  try{
   const opened=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}}});
   if(current!==generation){opened.getTracks().forEach(t=>t.stop());return;}
   stream=opened;video.srcObject=stream;el('preview').hidden=false;await video.play();
   if(current!==generation)return;
   status.textContent=scanPrompt();
   const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
   if(!ctx)throw Error('Canvas unavailable');
   const read=scannerFrameReader(globalThis.ZXing);
   let confirmation=null;
   function loop(){
    if(!running||current!==generation)return;
    if(!waiting&&video.videoWidth&&video.videoHeight){
     // Repeat a successful angle on the next frame so a rotated label can
     // pass the two-frame check without waiting for another full sweep.
     const plan=confirmation||scannerFramePlan(++frameNo);
     confirmation=null;
     const value=read(scannerFrameImage(canvas,ctx,video,plan),!plan.crop).trim();
     if(value&&value.length<=512&&value!==rejected){
      const now=Date.now();stable=value===last&&now-lastAt<900?stable+1:1;last=value;lastAt=now;
      if(stable>=2){
       waiting=true;status.textContent='Barcode found. Checking with Counts…';ping('result',audio?.state==='running'?{value,audioReady:true}:{value});
       ackTimer=setTimeout(()=>failed('Counts did not respond. Return to Counts and try again or use Photo scan.'),4500);
      }else confirmation=plan;
     }
    }
    timer=setTimeout(loop,110);
   }
   loop();
  }catch(e){
   if(current===generation)failed(e?.name==='NotAllowedError'?'Camera access was not allowed. Allow it and try again, or return to Counts and use Photo scan.':'Could not start the camera. Try again or use Photo scan in Counts.');
  }
 }
 start.addEventListener('click',()=>{armFeedback();begin();});
 if(authorized)begin();
 else{status.textContent='Waiting for Counts to confirm the save…';ping('ready');}
}
if(typeof document!=='undefined')startInventoryScanner();
