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
 const feedbackButton=el('feedback');
 const opener=window.opener,req=parseScannerRequest(location.hash);
 if(!req||!opener)return;
 history.replaceState(null,'',location.pathname);
 el('heading').textContent=req.target==='location'?'Scan location':'Scan product';
 back.hidden=false;
 let stream=null,timer=null,ackTimer=null,generation=0,running=false,waiting=false,last='',stable=0,rejected='',frameNo=0,lastAt=0;
 let authorized=req.flow!=='wait',audio=null,returnTimer=null,feedbackTapped=false;
 const Audio=globalThis.AudioContext||globalThis.webkitAudioContext;
 const canVibrate=typeof navigator.vibrate==='function';
 function showFeedbackButton(){
  feedbackButton.hidden=!(Audio&&audio?.state!=='running'||canVibrate&&!feedbackTapped&&!navigator.userActivation?.hasBeenActive);
 }
 function armFeedback(){
  try{
   if(Audio){
    audio??=new Audio();
    if(audio.state!=='running')audio.resume().then(showFeedbackButton).catch(()=>{});
   }
  }catch(_){}
  showFeedbackButton();
 }
 function cueAccepted(skipSound){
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
 feedbackButton.addEventListener('click',()=>{feedbackTapped=true;armFeedback();});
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
 const leave=()=>{clearTimeout(returnTimer);stop();try{opener.focus();}catch(_){}window.close();};
 function failed(message){stop();status.textContent=message;start.hidden=false;}
 back.addEventListener('click',()=>{ping('cancel');leave();});
 window.addEventListener('pagehide',()=>{clearTimeout(returnTimer);stop();});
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
      const now=Date.now();stable=value===last&&now-lastAt<900?stable+1:1;last=value;lastAt=now;
      if(stable>=2){
       waiting=true;status.textContent='Barcode found. Checking with Counts…';ping('result',audio?.state==='running'?{value,audioReady:true}:{value});
       ackTimer=setTimeout(()=>failed('Counts did not respond. Return to Counts and try again or use Photo scan.'),4500);
      }
     }
    }
    timer=setTimeout(loop,110);
   }
   loop();
  }catch(e){
   if(current===generation)failed(e?.name==='NotAllowedError'?'Camera access was not allowed. Allow it and try again, or return to Counts and use Photo scan.':'Could not start the camera. Try again or use Photo scan in Counts.');
  }
 }
 start.addEventListener('click',()=>{feedbackTapped=true;armFeedback();begin();});
 if(authorized)begin();
 else{status.textContent='Waiting for Counts to confirm the save…';ping('ready');}
}
if(typeof document!=='undefined')startInventoryScanner();
