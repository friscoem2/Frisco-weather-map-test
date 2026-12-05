import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
export function buildConfig(env=process.env,{pages=false}={}) {
  const base=String(env.WX_PROXY_BASE || (pages?'':'/api')).trim().replace(/\/+$/,'');
  if(base && base!=='/api' && !/^https:\/\/[^\s]+$/.test(base))throw Error('WX_PROXY_BASE must be /api or an HTTPS API URL ending in /api');
  if(pages && !/^https:\/\//.test(base))throw Error('GitHub Pages requires WX_PROXY_BASE=https://YOUR-APP.vercel.app/api');
  const cfg={proxyBase:base,dataProxy:base?base+'/upstream':'',cartoTiles:env.CARTO_API_KEY&&base?base+'/carto/dark_all/{z}/{x}/{y}{r}.png':'',windDataUrl:String(env.WIND_DATA_URL||'')};
  // For Pages, the backend keeps the key; the public variable only enables its tile route.
  if(pages && env.CARTO_ENABLED==='true')cfg.cartoTiles=base+'/carto/dark_all/{z}/{x}/{y}{r}.png';
  return '// Public configuration only. Credentials stay in the server environment.\nwindow.WX_CONFIG = '+JSON.stringify(cfg)+';\n';
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  fs.writeFileSync(path.join(root,'public/js/config.js'),buildConfig(process.env,{pages:process.argv.includes('--pages')}));
  console.log('Built Frisco Weather public configuration. No credentials are emitted.');
}
