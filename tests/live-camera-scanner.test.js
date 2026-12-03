'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
const scannerSource=fs.readFileSync('scanner/scanner.js','utf8');
const getScanner=new Function('document','window','location','history','navigator','globalThis','setTimeout','clearTimeout',
 scannerSource.replace("if(typeof document!=='undefined')startInventoryScanner();","")+
 '\nreturn {parseScannerRequest,scannerReplyMatches,startInventoryScanner};');
const nonce='test-nonce-0000000000012345', origin='https://n-abc123-script.googleusercontent.com';
const hash=(host=origin,token=nonce)=>'#'+new URLSearchParams({origin:host,nonce:token,target:'product'});
const documentState={},windowEvents={},sent=[],queue=[];
const el=id=>documentState[id]??={textContent:'',hidden:false,events:{},addEventListener(event,fn){this.events[event]=fn;}};
const opener={postMessage(data,targetOrigin){sent.push({data,targetOrigin});},focus(){}};
let closed=false,stopped=false,permissions=[];
const window={opener,close(){closed=true;},addEventListener(name,fn){windowEvents[name]=fn;}};
const image={height:1,width:1,data:new Uint8ClampedArray([0,0,0,255])};
const document={getElementById:el,createElement:()=>({getContext:()=>({drawImage(){},getImageData:()=>image,translate(){},rotate(){}})})};
Object.assign(el('camera'),{videoWidth:300,videoHeight:150,play:async()=>{}});
const track={stop(){stopped=true;}};
let label='TEST-001';
const z={MultiFormatReader:class{decode(){return {getText:()=>label};}},DecodeHintType:{TRY_HARDER:0,POSSIBLE_FORMATS:1},BarcodeFormat:{CODE_128:1},
 RGBLuminanceSource:class{},BinaryBitmap:class{},HybridBinarizer:class{}};
const {parseScannerRequest,scannerReplyMatches,startInventoryScanner}=getScanner(document,window,{hash:hash(),pathname:'/scanner/'},{replaceState(){}},
 {mediaDevices:{getUserMedia:async option=>{permissions.push(option);return {getTracks:()=>[track]};}}},{ZXing:z},
 (fn,delay)=>{const id={fn,delay,cancelled:false};queue.push(id);return id;},id=>{if(id)id.cancelled=true;});
assert.deepEqual(parseScannerRequest(hash()),{origin,nonce,target:'product'});
for(const bad of ['https://evil.example','https://script.googleusercontent.com.evil.example','https://script.google.com/path','http://script.google.com','https://script.google.com:444']){
 assert.equal(parseScannerRequest(hash(bad)),null);
}
assert.equal(parseScannerRequest(hash(origin,'short')),null);
const ack={source:opener,origin,data:{protocol:'bmd-inventory-live-scan-v1',nonce,type:'accepted'}};
assert.equal(scannerReplyMatches({...ack,source:{}},opener,{origin,nonce}),false);
assert.equal(scannerReplyMatches({...ack,data:{...ack.data,nonce:'wrong'}},opener,{origin,nonce}),false);
async function test(){
 startInventoryScanner();
 for(let i=0;i<5;i++)await Promise.resolve();
 assert.equal(permissions[0].audio,false);
 assert.equal(permissions[0].video.facingMode.ideal,'environment');
 assert.equal(sent.length,0,'One decoded frame must not return a result');
 queue.find(q=>q.delay===110).fn();
 assert.deepEqual(sent,[{targetOrigin:origin,data:{protocol:'bmd-inventory-live-scan-v1',nonce,type:'result',value:'TEST-001'}}]);
 assert.equal(stopped,false);
 windowEvents.message({...ack,origin:'https://evil.example'});
 assert.equal(closed,false,'Untrusted acknowledgment must not close scanner');
 windowEvents.message(ack);
 assert.equal(closed,true);assert.equal(stopped,true,'Accepted result releases camera');
 const savedHash=hash().replace('target=product','target=location')+'&flow=wait';
 queue.length=0;sent.length=0;permissions.length=0;closed=false;stopped=false;
 const waitScanner=getScanner(document,window,{hash:savedHash,pathname:'/scanner/'},{replaceState(){}},
  {mediaDevices:{getUserMedia:async option=>{permissions.push(option);return {getTracks:()=>[track]};}}},{ZXing:z},
  (fn,delay)=>{const id={fn,delay,cancelled:false};queue.push(id);return id;},id=>{if(id)id.cancelled=true;});
 waitScanner.startInventoryScanner();
 assert.deepEqual(sent.map(x=>x.data.type),['ready']);
 assert.equal(permissions.length,0,'A reserved scanner cannot turn on camera until Counts verifies the save');
 windowEvents.message({...ack,data:{...ack.data,type:'start'}});
 for(let i=0;i<5;i++)await Promise.resolve();
 assert.equal(permissions.length,1);
 queue.find(q=>q.delay===110&&!q.cancelled).fn();
 assert.equal(sent.at(-1).data.value,'TEST-001');
 windowEvents.message({...ack,data:{...ack.data,type:'next-product',location:'TEST-001'}});
 assert.equal(stopped,false,'Location acceptance leaves the camera running');
 assert.equal(el('locationBanner').textContent,'Location set: TEST-001');
 label='TEST-PRODUCT';
 for(let step=0;step<2;step++){const task=queue.filter(q=>q.delay===110&&!q.cancelled).at(-1);task.fn();}
 assert.equal(sent.at(-1).data.value,'TEST-PRODUCT');
 windowEvents.message(ack);
 assert.equal(closed,true);assert.equal(stopped,true);
 console.log('Live scanner validated: rear camera, trusted acknowledgment, continuous location-to-item, post-save activation and track cleanup.');
}
test().catch(e=>{console.error(e);process.exitCode=1;});
