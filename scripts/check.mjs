import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
const root=fileURLToPath(new URL('../',import.meta.url));
const publicRoot=path.join(root,'public');
function walk(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(item=>item.isDirectory()?walk(path.join(dir,item.name)):[path.join(dir,item.name)]);}
const files=walk(root).filter(file=>!file.includes(path.sep+'node_modules'+path.sep));
let scripts=0,refs=0;
for(const file of files.filter(file=>/\.(js|mjs|cjs)$/.test(file))){execFileSync(process.execPath,['--check',file],{stdio:'pipe'});scripts++;}
const html=fs.readFileSync(path.join(publicRoot,'index.html'),'utf8');
for(const match of html.matchAll(/(?:src|href)="\.\/([^"?#]+)"/g)){if(!fs.existsSync(path.join(publicRoot,match[1])))throw Error('Missing HTML asset: '+match[1]);refs++;}
const sw=fs.readFileSync(path.join(publicRoot,'sw.js'),'utf8');
for(const match of sw.matchAll(/'\.\/([^']+)'/g)){if(!fs.existsSync(path.join(publicRoot,match[1])))throw Error('Missing offline asset: '+match[1]);refs++;}
for(const file of files.filter(file=>file.startsWith(publicRoot)&&/\.(js|css|html|json)$/.test(file))){
  const source=fs.readFileSync(file,'utf8');
  if(/Raspberry(?! Island)|\bkiosk\b|\/api\/display-mode|\/home\/alexworden|systemctl|OPENSKY_CREDENTIALS|window\.CARTO_API_KEY/i.test(source))throw Error('Device code or browser credentials remain in '+path.relative(root,file));
}
const app=fs.readFileSync(path.join(publicRoot,'js/app.js'),'utf8');
for(const feature of ['conus_neet_v18','conus_pcpn_typ','reflectivityLoopPaused','selectConditionsObservation','loadRiverGaugeLayer','txdotFetchSnapshot','getAlertFeatures'])if(!app.includes(feature))throw Error('Missing feature '+feature);
const manifest=JSON.parse(fs.readFileSync(path.join(publicRoot,'manifest.json'),'utf8'));
for(const icon of manifest.icons)if(!fs.existsSync(path.join(publicRoot,icon.src)))throw Error('Missing app icon');
console.log('Passed: '+scripts+' JavaScript syntax checks, '+refs+' local asset references, feature preservation, and device code removal.');
