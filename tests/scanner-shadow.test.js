'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),{performance}=require('node:perf_hooks');
const decoder=fs.readFileSync('src/InventoryBarcodeDecoder.html','utf8').match(/<script>([\s\S]*)<\/script>/i)[1];
const z=new Function(decoder+'\nreturn globalThis.ZXing;')();
const {scannerNormalizeLighting,scannerFrameReader}=new Function(fs.readFileSync('scanner/scanner.js','utf8')+'\nreturn {scannerNormalizeLighting,scannerFrameReader};')();
const read=scannerFrameReader(z);
const all=['QR_CODE','DATA_MATRIX','CODE_128','ITF','CODE_39','CODE_93','EAN_13','EAN_8','UPC_A','UPC_E','PDF_417','AZTEC'].map(k=>z.BarcodeFormat[k]).filter(v=>v!==undefined);
const rawReader=new z.MultiFormatReader();
function rawRead(image,harder=false){
 const g=new Uint8ClampedArray(image.width*image.height);for(let i=0,j=0;i<g.length;i++,j+=4)g[i]=(image.data[j]+2*image.data[j+1]+image.data[j+2])>>2;
 try{return rawReader.decode(new z.BinaryBitmap(new z.HybridBinarizer(new z.RGBLuminanceSource(g,image.width,image.height))),new Map([[z.DecodeHintType.POSSIBLE_FORMATS,all],[z.DecodeHintType.TRY_HARDER,harder]])).getText();}catch(_){return '';}
}
const value='12345',startStop='*'+value+'*';
const bits=[];
for(const char of startStop){
 const pattern=char==='*'?z.Code39Reader.ASTERISK_ENCODING:z.Code39Reader.CHARACTER_ENCODINGS[z.Code39Reader.ALPHABET_STRING.indexOf(char)];
 for(let i=0;i<9;i++){const n=(pattern>>(8-i))&1?6:2;for(let x=0;x<n;x++)bits.push(i%2===0)}
 bits.push(false,false);
}
function image(shadow=1,edge=0,slope=0,blank=false){
 const width=440,height=180,data=new Uint8ClampedArray(width*height*4),left=Math.floor((width-bits.length)/2);
 for(let y=0,i=0;y<height;y++)for(let x=0;x<width;x++,i+=4){
  const ink=!blank&&y>=50&&y<122&&bits[x-left];
  const shade=x>width/2+edge+slope*(y-height/2)?shadow:1;
  const v=Math.round((ink?30:240)*shade+(shade<1?8:0));
  data[i]=data[i+1]=data[i+2]=v;data[i+3]=255;
 }return {width,height,data};
}
let repaired=0;
const normal=image();
assert.equal(rawRead(normal),value);assert.equal(read(normal,false),value);
for(const [factor,edge,slope] of [[.30,-32,0],[.30,30,0],[.40,0,0],[.35,12,.25],[.45,-16,-.30],[.55,0,.5]]){
 const fixture=image(factor,edge,slope),baseline=rawRead(fixture),corrected=read(fixture,false);
 assert.equal(corrected,value,'Failed to decode synthetic hard shadow '+[factor,edge,slope].join(','));
 if(!baseline)repaired++;
 else assert.equal(corrected,baseline,'Normal raw result must take priority');
}
assert.ok(repaired>0,'Regression must include shadows that failed the raw decoder');
assert.equal(read(image(.3,0,0,true),true),'','Shadow alone is not a barcode');
// O(n) queue result matches an unoptimized sliding-window reference.
for(const r of [1,4,12,24,48]){
 const w=37,h=7,g=Uint8ClampedArray.from({length:w*h},(_,i)=>(i*197+Math.floor(i/9)*17)%256),actual=scannerNormalizeLighting(g,w,h,r);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  let a=0,b=0;for(let k=Math.max(0,x-r);k<=x;k++)a=Math.max(a,g[y*w+k]);for(let k=x;k<=Math.min(w-1,x+r);k++)b=Math.max(b,g[y*w+k]);
  assert.equal(actual[y*w+x],Math.min(255,Math.round(g[y*w+x]*255/Math.max(20,Math.min(a,b)))));
 }
}
const gray=new Uint8ClampedArray(1000*600).fill(170);let start=performance.now();scannerNormalizeLighting(gray,1000,600,45);console.log('PASS: ordinary code, six hard-shadow Code 39 fixtures ('+repaired+' raw failures recovered), blank shadow rejected, exact queue reference; 600k pixel correction '+Math.round(performance.now()-start)+' ms in Node.');
