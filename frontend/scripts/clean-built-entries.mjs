/** Preserve shared SDK/vendor assets; remove superseded Vite entry bundles only. */
import {readFile,readdir,unlink} from 'node:fs/promises';
const root=new URL('../../src/caddforge_gui/static/',import.meta.url);
const html=await readFile(new URL('index.html',root),'utf8');
for(const name of await readdir(new URL('assets/',root))){
 if(/^index-[A-Za-z0-9_-]+\.(js|css)$/.test(name)&&!html.includes(`/assets/${name}`))await unlink(new URL(`assets/${name}`,root));
}
