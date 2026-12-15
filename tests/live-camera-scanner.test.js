'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
const scannerSource=fs.readFileSync('scanner/scanner.js','utf8');
const scannerPage=fs.readFileSync('scanner/index.html','utf8'),scannerCss=fs.readFileSync('scanner/scanner.css','utf8');
assert.match(scannerPage,/<div class="preview" id="preview" hidden>[\s\S]*?<p id="locationBanner" class="location-banner" role="status" aria-atomic="true" hidden><\/p>\s*<\/div>/);
assert.match(scannerCss,/\.location-banner\{[^}]*position:absolute[^}]*background:#60e595/);
assert.match(scannerCss,/\.preview\.scan-rejected \.guide\{border-color:#ff646c/);
const getScanner=new Function('document','window','location','history','navigator','globalThis','setTimeout','clearTimeout',
 scannerSource.replace("if(typeof document!=='undefined')startInventoryScanner();","")+
 '\nreturn {parseScannerRequest,scannerReplyMatches,startInventoryScanner,scannerFramePlan};');
const nonce='test-nonce-0000000000012345', origin='https://n-abc123-script.googleusercontent.com';
const hash=(host=origin,token=nonce)=>'#'+new URLSearchParams({origin:host,nonce:token,target:'product'});
const documentState={},windowEvents={},sent=[],queue=[];
const classes=new Set(),classList={add(value){classes.add(value);},remove(...values){values.forEach(value=>classes.delete(value));}};
const el=id=>documentState[id]??={textContent:'',hidden:false,classList,events:{},addEventListener(event,fn){this.events[event]=fn;}};
const opener={postMessage(data,targetOrigin){sent.push({data,targetOrigin});},focus(){}};
let closed=false,stopped=false,permissions=[];
const window={opener,close(){closed=true;},addEventListener(name,fn){windowEvents[name]=fn;}};
const image={height:1,width:1,data:new Uint8ClampedArray([0,0,0,255])};
const document={getElementById:el,createElement:()=>({getContext:()=>({drawImage(){},fillRect(){angle=0;},getImageData:()=>image,translate(){},rotate(rad){angle=rad;}})})};
Object.assign(el('camera'),{videoWidth:300,videoHeight:150,play:async()=>{}});
const track={stop(){stopped=true;}};
let label='TEST-001',angle=0,sideways=false;
const z={MultiFormatReader:class{decode(){if(sideways&&angle!==Math.PI/2)throw Error('Not aligned');return {getText:()=>label};}},DecodeHintType:{TRY_HARDER:0,POSSIBLE_FORMATS:1},BarcodeFormat:{CODE_128:1},
 RGBLuminanceSource:class{},BinaryBitmap:class{},HybridBinarizer:class{}};
const {parseScannerRequest,scannerReplyMatches,startInventoryScanner,scannerFramePlan}=getScanner(document,window,{hash:hash(),pathname:'/scanner/'},{replaceState(){}},
 {mediaDevices:{getUserMedia:async option=>{permissions.push(option);return {getTracks:()=>[track]};}}},{ZXing:z},
 (fn,delay)=>{const id={fn,delay,cancelled:false};queue.push(id);return id;},id=>{if(id)id.cancelled=true;});
assert.deepEqual(parseScannerRequest(hash()),{origin,nonce,target:'product'});
assert.deepEqual(scannerFramePlan(1),{angle:0,crop:true},'First scan still uses the upright fast path');
assert.equal(scannerFramePlan(2).angle,90,'Second scan checks sideways labels');
const sweep=Array.from({length:68},(_,i)=>scannerFramePlan(i+1));
for(let angle=0;angle<180;angle+=15){
 for(const crop of [true,false]){
  assert.ok(sweep.some(plan=>(plan.angle+180)%180===angle&&plan.crop===crop),
   'Both crop sizes must cover angle '+angle);
 }
}
for(const bad of ['https://evil.example','https://script.googleusercontent.com.evil.example','https://script.google.com/path','http://script.google.com','https://script.google.com:444']){
 assert.equal(parseScannerRequest(hash(bad)),null);
}
assert.equal(parseScannerRequest(hash(origin,'short')),null);
const ack={source:opener,origin,data:{protocol:'bmd-inventory-live-scan-v1',nonce,type:'accepted'}};
assert.equal(scannerReplyMatches({...ack,source:{}},opener,{origin,nonce}),false);
assert.equal(scannerReplyMatches({...ack,data:{...ack.data,nonce:'wrong'}},opener,{origin,nonce}),false);
async function test(){
 sideways=true;
 startInventoryScanner();
 for(let i=0;i<5;i++)await Promise.resolve();
 assert.equal(permissions[0].audio,false);
 assert.equal(permissions[0].video.facingMode.ideal,'environment');
 assert.equal(sent.length,0,'One decoded frame must not return a result');
 queue.find(q=>q.delay===110).fn();
 assert.equal(sent.length,0,'The first sideways decode is not enough');
 queue.filter(q=>q.delay===110).at(-1).fn();
 assert.equal(angle,Math.PI/2,'Confirm on the same angle in the next frame');
 sideways=false;
 assert.deepEqual(sent,[{targetOrigin:origin,data:{protocol:'bmd-inventory-live-scan-v1',nonce,type:'result',value:'TEST-001'}}]);
 assert.equal(stopped,false);
 windowEvents.message({...ack,origin:'https://evil.example'});
 assert.equal(closed,false,'Untrusted acknowledgment must not close scanner');
 windowEvents.message(ack);
 assert.equal(closed,true);assert.equal(stopped,true,'Accepted result releases camera');
 const savedHash=hash().replace('target=product','target=location')+'&flow=wait';
 queue.length=0;sent.length=0;permissions.length=0;closed=false;stopped=false;
 let heard=0;const vibrations=[];
 class FakeAudioContext{
  constructor(){this.state='suspended';this.currentTime=0;this.destination={};}
  resume(){this.state='running';return Promise.resolve();}
  createOscillator(){return {frequency:{},connect(){},start(){heard++;},stop(){}};}
  createGain(){return {gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}},connect(){}};}
 }
 const waitScanner=getScanner(document,window,{hash:savedHash,pathname:'/scanner/'},{replaceState(){}},
  {vibrate(ms){vibrations.push(ms);return true;},mediaDevices:{getUserMedia:async option=>{permissions.push(option);return {getTracks:()=>[track]};}}},
  {ZXing:z,AudioContext:FakeAudioContext},
  (fn,delay)=>{const id={fn,delay,cancelled:false};queue.push(id);return id;},id=>{if(id)id.cancelled=true;});
 waitScanner.startInventoryScanner();
 assert.deepEqual(sent.map(x=>x.data.type),['ready']);
 assert.equal(permissions.length,0,'A reserved scanner cannot turn on camera until Counts verifies the save');
 assert.equal(el('feedback').events.click,undefined,'No separate feedback tap is registered');
 assert.equal(heard,0,'Arming audio automatically is not a successful-scan cue');
 windowEvents.message({...ack,data:{...ack.data,type:'start'}});
 for(let i=0;i<5;i++)await Promise.resolve();
 assert.equal(permissions.length,1);
 queue.find(q=>q.delay===110&&!q.cancelled).fn();
 assert.equal(sent.at(-1).data.value,'TEST-001');
 assert.equal(sent.at(-1).data.audioReady,true);
 assert.equal(heard,0,'Decoded but unaccepted scans are silent');
 assert.deepEqual(vibrations,[]);
 windowEvents.message({...ack,origin:'https://evil.example',data:{...ack.data,type:'rejected'}});
 assert.equal(classes.has('scan-rejected'),false,'Untrusted messages cannot flash the frame');
 windowEvents.message({...ack,data:{...ack.data,type:'rejected'}});
 assert.equal(classes.has('scan-rejected'),true,'An unknown location flashes red');
 assert.equal(stopped,false,'Rejecting a location keeps the camera running');
 label='VALID-LOCATION';
 for(let i=0;i<2;i++)queue.filter(q=>q.delay===110&&!q.cancelled).at(-1).fn();
 windowEvents.message({...ack,data:{...ack.data,type:'next-product',location:'VALID-LOCATION'}});
 assert.equal(classes.has('scan-rejected'),false,'Success replaces the red frame');
 assert.equal(classes.has('scan-accepted'),true);
 assert.equal(heard,1);
 assert.deepEqual(vibrations,[70]);
 assert.equal(stopped,false,'Location acceptance leaves the camera running');
 assert.equal(el('locationBanner').textContent,'Location set: VALID-LOCATION');
 assert.equal(el('locationBanner').hidden,false,'Accepted location stays visible for first product');
 label='TEST-PRODUCT';
 for(let step=0;step<2;step++){const task=queue.filter(q=>q.delay===110&&!q.cancelled).at(-1);task.fn();}
 assert.equal(sent.at(-1).data.value,'TEST-PRODUCT');
 label='RETRY-PRODUCT';windowEvents.message({...ack,data:{...ack.data,type:'rejected'}});
 assert.equal(classes.has('scan-rejected'),true,'An unknown product flashes red');
 assert.equal(stopped,false,'Rejecting a product keeps the camera running');
 queue.filter(q=>q.delay===900&&!q.cancelled).at(-1).fn();
 assert.equal(classes.has('scan-rejected'),false,'The frame returns to normal');
 assert.equal(heard,1,'Rejected item never beeps');
 assert.deepEqual(vibrations,[70]);
 for(let step=0;step<2;step++){const task=queue.filter(q=>q.delay===110&&!q.cancelled).at(-1);task.fn();}
 assert.equal(sent.at(-1).data.value,'RETRY-PRODUCT');
 windowEvents.message({...ack,data:{...ack.data,soundFallback:true}});
 assert.equal(heard,1,'If Counts already played the fallback, do not double-beep');
 assert.deepEqual(vibrations,[70,70]);
 assert.equal(closed,false);assert.equal(stopped,true,'The camera stops before the return cue finishes');
 queue.find(q=>q.delay===150&&!q.cancelled).fn();
 assert.equal(closed,true);
 console.log('Live scanner validated: rear camera, trusted acknowledgment, continuous location-to-item, post-save activation and track cleanup.');
}
test().catch(e=>{console.error(e);process.exitCode=1;});
