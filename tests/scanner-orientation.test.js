'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
const decoder=fs.readFileSync('src/InventoryBarcodeDecoder.html','utf8').match(/<script>([\s\S]*)<\/script>/i)[1];
const z=new Function(decoder+'\nreturn globalThis.ZXing;')();
const {scannerFramePlan,scannerFrameImage,scannerFrameReader}=new Function(
 fs.readFileSync('scanner/scanner.js','utf8')+'\nreturn {scannerFramePlan,scannerFrameImage,scannerFrameReader};')();
const upc='009800892259';
const left=['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
const right=left.map(x=>x.replace(/./g,b=>b==='0'?'1':'0'));
const bars='101'+[...upc.slice(0,6)].map(d=>left[d]).join('')+'01010'+[...upc.slice(6)].map(d=>right[d]).join('')+'101';
const location='PRA-C5-L4';
const qr=new z.QRCodeWriter().encode(location,z.BarcodeFormat.QR_CODE,150,150,new Map());
function fixture(angle,ink){
 const rad=angle*Math.PI/180,c=Math.cos(rad),s=Math.sin(rad);
 return {videoWidth:400,videoHeight:660,gray(x,y){
  x-=200;y-=330;
  return ink(c*x+s*y,c*y-s*x);
 }};
}
// Minimal nearest-neighbor canvas for the real production frame transform and
// the vendored decoder. This tests pixel decoding, not phone camera behavior.
function canvasContext(canvas){
 let tx,ty,c,s,pixels;
 return {
  fillRect(){tx=ty=0;c=1;s=0;pixels=new Uint8ClampedArray(canvas.width*canvas.height*4).fill(255);},
  translate(x,y){tx=x;ty=y;},
  rotate(r){c=Math.cos(r);s=Math.sin(r);},
  drawImage(video,sx,sy,sw,sh,dx,dy,dw,dh){
   for(let y=0,i=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++,i+=4){
    const u=c*(x+.5-tx)+s*(y+.5-ty)-dx,v=c*(y+.5-ty)-s*(x+.5-tx)-dy;
    if(u>=0&&u<dw&&v>=0&&v<dh)pixels[i]=pixels[i+1]=pixels[i+2]=video.gray(sx+u*sw/dw,sy+v*sh/dh);
   }
  },
  getImageData(){return {width:canvas.width,height:canvas.height,data:pixels};}
 };
}
const upcInk=(x,y)=>Math.abs(x)>171||Math.abs(y)>85?130:
 (Math.abs(y)<43&&bars[Math.floor(x/3+47.5)]==='1'?0:255);
const qrInk=(x,y)=>Math.abs(x)>=75||Math.abs(y)>=75?130:qr.get(Math.floor(x+75),Math.floor(y+75))?0:255;
const read=scannerFrameReader(z);
let cases=0,max=0;
for(const [value,ink] of [[upc,upcInk],[location,qrInk]]){
 for(let angle=0;angle<360;angle+=5){
  const video=fixture(angle,ink),canvas={},ctx=canvasContext(canvas);
  let matched=false;
  for(let attempt=1;attempt<=17;attempt++){
   const plan=scannerFramePlan(attempt);
   const result=read(scannerFrameImage(canvas,ctx,video,plan),!plan.crop);
   if(result===value){matched=true;max=Math.max(max,attempt);break;}
  }
  assert.ok(matched,value+' did not decode at '+angle+'°');
  cases++;
 }
}
console.log('Decoded UPC-A and QR in '+cases+' rotated fixtures; at most '+max+' attempts.');
