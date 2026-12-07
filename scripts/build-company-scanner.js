'use strict';
const fs=require('node:fs'),path=require('node:path');
const output=process.argv[2];
if(!output)throw Error('Usage: node scripts/build-company-scanner.js <new output directory>');
const root=path.resolve(__dirname,'..');
const decoder=fs.readFileSync(path.join(root,'src','InventoryBarcodeDecoder.html'),'utf8')
 .match(/^\s*<script>\s*([\s\S]+?)\s*<\/script>\s*$/i);
if(!decoder)throw Error('Could not extract the local barcode decoder.');
// A fresh directory prevents accidentally publishing unrelated files.
fs.mkdirSync(output);
for(const file of ['index.html','scanner.css','scanner.js']){
 fs.copyFileSync(path.join(root,'scanner',file),path.join(output,file));
}
fs.copyFileSync(path.join(root,'docs','ZXING-LICENSE.txt'),path.join(output,'ZXING-LICENSE.txt'));
fs.writeFileSync(path.join(output,'decoder.js'),decoder[1]+'\n');
console.log('Static company scanner built. Nothing was uploaded.');
