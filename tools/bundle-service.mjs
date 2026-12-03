import {createRequire} from 'node:module';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
let build;
for(const path of ['ps5-react/package.json','ps5-react/.deps/embeddedReact/bridges/quickjs/js/package.json']){
  try{({build}=createRequire(resolve(root,path))('esbuild'));break;}catch{}
}
if(!build)throw new Error('The service bundle needs the existing embedded-react/esbuild build dependency. Run the framework setup first.');
await build({entryPoints:[resolve(root,'remote/service/main.js')],outfile:process.argv[2],bundle:true,
  format:'iife',platform:'neutral',target:'es2020',minify:false,treeShaking:true,
  define:{'process.env.NODE_ENV':'"production"'},
  alias:{'@ps5-react/core':resolve(root,'remote/service/core.js')},
  nodePaths:[resolve(root,'ps5-react/node_modules')],loader:{'.png':'dataurl','.jpg':'dataurl'}});
