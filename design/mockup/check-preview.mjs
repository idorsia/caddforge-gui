// Dependency-free checks for the isolated design preview; no scientific engines.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';

const root=path.dirname(fileURLToPath(import.meta.url));
const source=fs.readFileSync(path.join(root,'app.js'),'utf8');
const classes=()=>({add(){},remove(){}});
const elements={app:{innerHTML:''},overlay:{innerHTML:''},toast:{textContent:'',classList:classes()}};
const events=new Map();
const document={activeElement:null,documentElement:{dataset:{}},body:{style:{},appendChild(){}},title:'',
  getElementById:id=>elements[id]||null,querySelector:()=>null,querySelectorAll:()=>[],
  addEventListener(type,fn){events.set(type,[...(events.get(type)||[]),fn])},
  createElement(){return {style:{},click(){},remove(){}}},
};
const context={document,location:{hash:'#/overview'},localStorage:{getItem:()=>null,setItem(){}},console,
  setTimeout:()=>0,clearTimeout(){},requestAnimationFrame:()=>0,Blob,URL,URLSearchParams,
};
context.window=context;context.addEventListener=()=>{};context.scrollTo=()=>{};
vm.createContext(context);vm.runInContext(source,context,{filename:'app.js'});
const app=context.CADDForgeMockup;
assert(app,'Preview API initialized');
// Exercise the molecular illustration with the same canvas API used by browsers.
let strokes=0;
const fakeContext=new Proxy({createRadialGradient:()=>({addColorStop(){}}),stroke(){strokes++}}, {get:(o,k)=>k in o?o[k]:()=>{},set:(o,k,v)=>{o[k]=v;return true}});
const fakeCanvas={width:0,height:0,getBoundingClientRect:()=>({width:580,height:350}),getContext:()=>fakeContext};
app.drawMolecule(fakeCanvas);assert(strokes>200,'Molecular illustration must draw its scene');
app.state.viewer.hydrogens=true;app.state.theme='dark';app.drawMolecule(fakeCanvas);app.state.viewer.hydrogens=false;app.state.theme='light';
let screens=0;
const snapshots=[];
function checkScreen(route){context.location.hash='#/'+route;const html=app.renderPage(route);assert(html.includes('<main'),'Main landmark missing: '+route);assert(!html.includes('undefined'),'Undefined data rendered: '+route);assert(!html.includes('NaN'),'Invalid number rendered: '+route);assert(html.includes('Design preview'),'Preview identification missing');screens++;snapshots.push({route,html});return html}
for(const page of ['overview','jobs','tools','settings'])checkScreen(page);
for(const key of Object.keys(app.tools))for(const step of key==='rbfe'?['inputs','network','method','compute','review']:['inputs','method','compute','review'])checkScreen(`new/${key}/${step}`);
for(const id of ['cf-02642','cf-02644','cf-02639','cf-02645'])for(const tab of ['overview','results','logs','configuration','files'])checkScreen(`job/${id}/${tab}`);
assert.equal(app.networkComponents(),1);
assert.equal(app.poses.length,72);
assert.equal(new Set(app.poses.map(p=>p.id)).size,72,'Pose IDs must be unique');
assert.equal(new Set(app.poses.map(p=>p.ligand)).size,24);
assert.deepEqual(Array.from(app.validation('gnina')),[]);

// Shared compute form and config preserve explicit false-like and zero values.
const d=app.state.drafts.gnina;
d.backend='local';assert(checkScreen('new/gnina/compute').includes('CPU threads'));
d.backend='slurm';d.gpus='0';assert(checkScreen('new/gnina/compute').includes('Slurm cluster'));
assert(checkScreen('new/gnina/review').includes('0 GPU'));
d.walltime='invalid';assert(app.validation('gnina').some(e=>e.includes('time limit')));d.walltime='02:00:00';
d.cpus='0';assert(app.validation('gnina').some(e=>e.includes('CPU')));d.cpus='8';
d.name='<script>bad()</script>';const escaped=checkScreen('new/gnina/review');assert(!escaped.includes('<script>bad()'));assert(escaped.includes('&lt;script&gt;'));d.name='BRD4 · fragment screen';
d.source='path';d.receptor='/shared/my-protein.pdb';const paths=checkScreen('new/gnina/inputs');assert(paths.includes('value="/shared/my-protein.pdb"'));assert(!paths.includes('/shared/cadd/brd4//shared'));d.source='upload';d.receptor='brd4_prepared.pdb';

// Historical job configuration is independent of editable drafts.
const job=app.state.jobs.find(j=>j.id==='cf-02642');const oldName=job.config.name;d.name='Changed draft';
const historical=checkScreen('job/cf-02642/configuration');assert(historical.includes(oldName));assert(!historical.includes('Changed draft'));d.name=oldName;

// Pose selection changes the displayed identity, files, and metrics together.
app.actions['select-pose']({dataset:{value:'CF-0047-p03'}});
const selected=checkScreen('job/cf-02642/results');assert(selected.includes('CF-0047-p03'));assert(selected.includes('CF-0047_pose03_protein.pdb'));assert(selected.includes('aria-selected="true"'));
app.state.poseMode='ligands';app.state.selectedPose='CF-0047-p01';
assert(checkScreen('job/cf-02642/results').includes('of 24'));app.state.poseMode='poses';

// Graph editing retains identity, exposes disconnected states, and supports undo.
const originalCount=app.state.networkEdges.length;
app.actions['remove-edge']({dataset:{value:'e3'}});assert.equal(app.state.networkEdges.length,originalCount-1);
app.actions['network-undo']();assert.equal(app.state.networkEdges.length,originalCount);
app.state.networkNodes.push({id:'TEST-UNCONNECTED',x:650,y:60,variant:1});assert.equal(app.networkComponents(),2);assert(app.validation('rbfe').some(e=>e.includes('disconnected')));
assert(checkScreen('new/rbfe/network').includes('Review disconnected ligands'));
app.state.connectMode=true;app.state.connectSource='TEST-UNCONNECTED';app.actions['select-node']({dataset:{value:'CF-0047'}});assert.equal(app.networkComponents(),1);assert.equal(app.state.networkEdges.at(-1).score,null);
app.state.networkNodes=app.state.networkNodes.filter(n=>n.id!=='TEST-UNCONNECTED');app.state.networkEdges=app.state.networkEdges.filter(e=>e.a!=='TEST-UNCONNECTED'&&e.b!=='TEST-UNCONNECTED');

// Error and empty states never discard the recorded result table.
app.state.previewState='missing-pose';const missing=checkScreen('job/cf-02642/results');assert(missing.includes('Pose artifact unavailable'));assert(missing.includes('Binding poses'));
app.state.previewState='empty';assert(checkScreen('overview').includes('Your workspace is ready'));
app.state.previewState='disconnected';assert(checkScreen('job/cf-02642/results').includes('Previously loaded results remain available'));
app.state.previewState='populated';app.state.theme='dark';checkScreen('new/gnina/compute');app.state.theme='light';

// An example submission can only add an in-memory preview job.
context.location.hash='#/new/gnina/review';const before=app.state.jobs.length;app.actions.submit();assert.equal(app.state.jobs.length,before+1);assert(app.state.jobs[0].id.startsWith('cf-preview-'));assert.equal(app.state.jobs[0].config.name,d.name);
assert(!/\b(fetch|XMLHttpRequest|WebSocket|EventSource)\s*\(/.test(source),'Preview must not call a backend');

const handlers=[...source.matchAll(/data-action="([a-z-]+)"/g)].map(m=>m[1]);for(const action of new Set(handlers))assert(action in app.actions,'Unimplemented action: '+action);
assert(!/\bhttps?:\/\//.test(fs.readFileSync(path.join(root,'index.html'),'utf8')),'Preview must not depend on remote assets');
const out=process.argv[2];if(out)fs.writeFileSync(out,JSON.stringify(snapshots));
console.log(`PASS: ${screens} rendered screen/state variants; setup, validation, immutable example configs, exact pose selection, network editing, and in-memory submission.`);
console.log('Rendering checks use a minimal DOM harness; they do not replace visual browser QA.');
