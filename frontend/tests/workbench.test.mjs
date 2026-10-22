import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

// Exercise shipped TypeScript and React controls directly, without test-only copies.
const bundle=await build({stdin:{contents:`export * from './src/lib/ids';export * from './src/lib/theme';export * from './src/lib/molecular';export * from './src/lib/progress';export {ProgressReport} from './src/components/ProgressReport';export {JobCancelButton} from './src/components/JobCancelButton';export {DeleteJobButton,deleteJob} from './src/components/DeleteJobButton';export * from './src/lib/schema';export * from './src/lib/api';export * from './src/components/SchemaForm';export * from './src/components/WorkbenchUI';export {saveDraft,loadDraft,clearDraft} from './src/pages/JobBuilderPage';export {NetworkResults} from './src/components/AnalysisViews';export {renderToStaticMarkup} from 'react-dom/server';export {createElement} from 'react';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,platform:'node',format:'cjs'});
const entries=new Map();globalThis.window={__BASE_PATH__:'/caddforge'};
globalThis.sessionStorage={getItem:key=>entries.get(key)??null,setItem:(key,value)=>entries.set(key,value),removeItem:key=>entries.delete(key)};
globalThis.localStorage=globalThis.sessionStorage;
const common={exports:{}};
new Function('require','module','exports',bundle.outputFiles[0].text)(createRequire(import.meta.url),common,common.exports);
const module=common.exports;
const {resolveSchema,concrete,schemaDefault,configYaml,withBase,apiGet,saveDraft,loadDraft,SchemaField,NetworkResults,createElement,renderToStaticMarkup}=module;

test('dark is the default, with explicit light preference and unavailable storage supported',()=>{
 entries.delete('caddforge-theme');assert.equal(module.initialTheme(),'dark');
 entries.set('caddforge-theme','light');assert.equal(module.initialTheme(),'light');
 entries.set('caddforge-theme','dark');assert.equal(module.initialTheme(),'dark');
 const previous=globalThis.localStorage;
 try{globalThis.localStorage={getItem(){throw new Error('Storage blocked')}};assert.equal(module.initialTheme(),'dark');}
 finally{globalThis.localStorage=previous;entries.delete('caddforge-theme');}
 const updates=[];const plugin={canvas3d:{setProps:props=>updates.push(props)}};
 module.applyViewerTheme(plugin,'dark');module.applyViewerTheme(plugin,'light');
 assert.equal(updates[0].renderer.backgroundColor,0x142027);assert.equal(updates[1].renderer.backgroundColor,0xf5f7f9);
});

function productionMolstar() {
 // Only event/element stubs are needed for parsing and focus representations.
 // No canvas is mocked: these tests deliberately exercise the real bundled engine headlessly.
 const context=vm.createContext({console,Buffer,process,require:createRequire(import.meta.url),
  window:{addEventListener(){},removeEventListener(){}},
  document:{createElement:()=>({}),addEventListener(){},removeEventListener(){}},
  setTimeout,clearTimeout,setInterval,clearInterval,URL,TextEncoder,TextDecoder,performance,fetch,AbortController});
 vm.runInContext(readFileSync('../src/caddforge_gui/static/vendor/molstar/molstar.js','utf8'),context);
 return context.molstar;
}

test('viewer startup supplies CSS color strings while runtime theme updates use numeric colors',async()=>{
 const element={};const colors=[];
 const molstar={Viewer:{create:async(host,options)=>{
  assert.equal(host,element);
  // Viewer.create passes this value through Mol* decodeColor, which calls toLowerCase.
  colors.push(options.viewportBackgroundColor.toLowerCase());
  return {plugin:{}};
 }}};
 await module.createMolecularViewer(molstar,element,'dark');
 await module.createMolecularViewer(molstar,element,'light');
 assert.deepEqual(colors,['#142027','#f5f7f9']);
});

const receptorPdb='ATOM      1  CA  ALA A   1       0.000   0.000   0.000  1.00 20.00           C  \nATOM      2  CA  ALA A   2      30.000   0.000   0.000  1.00 20.00           C  \nEND\n';
const ligandSdf='Ligand\n CADDForge\n\n  2  1  0  0  0  0            999 V2000\n    3.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n    4.2000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0\n  1  2  2  0  0  0  0\nM  END\n$$$$\n';

test('ligand focus displays nearby receptor residues across files and retains SDF chemistry',async()=>{
 const molstar=productionMolstar(),lib=molstar.lib;
 const plugin=new lib.plugin.PluginContext(lib.plugin.DefaultPluginSpec());await plugin.init();
 try{
  const receptor=await module.parseSceneStructure(plugin,receptorPdb,'pdb');
  const ligand=await module.parseSceneStructure(plugin,ligandSdf,'sdf');
  const scene=await module.combineSceneStructures(plugin,molstar,[receptor,ligand]);
  assert.equal(scene.obj.data.elementCount,4);assert.equal(scene.obj.data.models.length,2);
  const unit=scene.obj.data.units.find(u=>u.model===ligand.obj.data.models[0]);
  assert.equal(unit.conformation.x(unit.elements[0]),3);
  const originalUnit=ligand.obj.data.units[0];
  assert.equal(unit.conformation.x(unit.elements[1]),originalUnit.conformation.x(originalUnit.elements[1]));
  assert.ok([...unit.bonds.edgeProps.order].includes(2),'SDF double bond is preserved');
  assert.equal(new Set(scene.obj.data.units.map(u=>u.id)).size,scene.obj.data.units.length);
  const components=plugin.managers.structure.component;
  await components.setOptions({...components.state.options,hydrogens:'hide-all'});
  await plugin.builders.structure.representation.applyPreset(scene,'auto',{ignoreHydrogens:true});
  const {Structure,StructureElement}=lib.structure;
  const loci=StructureElement.Loci.all(Structure.create([unit],{parent:scene.obj.data}));
  plugin.managers.structure.focus.setFromLoci(loci);
  const findPocket=()=>[...plugin.state.data.cells.values()].find(cell=>cell.transform.tags?.includes('structure-focus-surr-sel')&&cell.obj?.data?.elementCount===3);
  for(let i=0;i<100&&!findPocket();i++)await new Promise(resolve=>setTimeout(resolve,10));
  const pocket=findPocket();assert.ok(pocket,'Mol* click-focus creates a pocket across the receptor/ligand models');
  const proteinUnits=pocket.obj.data.units.filter(u=>u.model===receptor.obj.data.models[0]);
  assert.equal(proteinUnits.reduce((sum,u)=>sum+u.elements.length,0),1,'nearby residue is included; distant residue is excluded');
  assert.ok([...plugin.state.data.cells.values()].some(cell=>cell.transform.tags?.includes('structure-focus-surr-repr')),'binding pocket is represented');
  await plugin.clear();
  assert.equal([...plugin.state.data.cells.values()].filter(cell=>cell.transform.tags?.includes('structure-focus-surr-sel')).length,0);
  const ligandOnly=await module.parseSceneStructure(plugin,ligandSdf,'sdf');
  assert.equal((await module.combineSceneStructures(plugin,molstar,[ligandOnly])).obj.data.elementCount,2);
 }finally{plugin.dispose();}
});

test('nullable scalar variants preserve false and zero',()=>{
 const root={$defs:{Count:{type:'integer',minimum:1}}};
 assert.equal(resolveSchema({$ref:'#/$defs/Count'},root).minimum,1);
 assert.equal(concrete({anyOf:[{type:'boolean'},{type:'null'}]},root,false).type,'boolean');
 assert.equal(schemaDefault({type:'boolean',default:false},root),false);
 assert.equal(schemaDefault({type:'number',default:0},root),0);
 assert.equal(schemaDefault({anyOf:[{type:'null'},{type:'string'}],default:null},root),null);
 assert.deepEqual(schemaDefault({type:'array'},root),[]);
});

test('YAML exporter preserves empty objects, explicit null, false and zero',()=>{
 const text=configYaml({options:{},items:[],enabled:false,count:0,maybe:null,unset:undefined,nested:{text:'line\nbreak'}});
 assert.match(text,/"options": \{\}/);assert.match(text,/"items": \[\]/);
 assert.match(text,/"enabled": false/);assert.match(text,/"count": 0/);assert.match(text,/"maybe": null/);
 assert.doesNotMatch(text,/unset/);assert.match(text,/line\\nbreak/);
});

test('schema controls render required enums, booleans and nested input selectors',()=>{
 const render=props=>renderToStaticMarkup(createElement(SchemaField,{name:'field',root:{},onChange:()=>{},...props}));
 assert.match(render({schema:{type:'boolean'},value:false}),/<option value="false" selected="">Disabled/);
 assert.match(render({schema:{type:'integer'},value:0}),/value="0"/);
 assert.match(render({schema:{type:'string',enum:['one','two']},required:true}),/Choose a value/);
 const html=render({name:'complexes',schema:{type:'array',items:{type:'object',properties:{protein_pdb:{type:'string',format:'path'}}}},value:[{protein_pdb:'/protein.pdb'}],ports:[{config_field:'complexes',runtime_selector:'complexes[].protein_pdb',kind:'protein_structure'}]});
 assert.match(html,/Server path/);assert.match(html,/Previous job/);assert.match(html,/protein.pdb/);
});

test('base-path and token are applied exactly once',async()=>{
 assert.equal(withBase('/api/v1/jobs'),'/caddforge/api/v1/jobs');
 assert.equal(withBase('/caddforge/api/v1/jobs'),'/caddforge/api/v1/jobs');
 entries.set('caddforge-api-token','session-token');
 globalThis.fetch=async(url,options)=>{assert.equal(url,'/caddforge/api/v1/jobs');assert.equal(options.headers.get('Authorization'),'Bearer session-token');return {ok:true,json:async()=>({items:[]})}};
 assert.deepEqual(await apiGet('/api/v1/jobs'),{items:[]});
});

test('job deletion is authenticated, explicitly selects file removal and blocks active/child buttons',async()=>{
 const calls=[];entries.set('caddforge-api-token','session-token');
 globalThis.fetch=async(url,options)=>{
  calls.push(url);assert.equal(options.method,'DELETE');assert.equal(options.headers.get('Authorization'),'Bearer session-token');
  return {ok:true,json:async()=>({deleted:true,cleanup_paths:[]})};
 };
 await module.deleteJob('job name',false);await module.deleteJob('job name',true);
 assert.deepEqual(calls,['/caddforge/api/v1/jobs/job%20name?delete_files=false','/caddforge/api/v1/jobs/job%20name?delete_files=true']);
 const render=job=>renderToStaticMarkup(createElement(module.DeleteJobButton,{job,onDeleted:()=>{}}));
 assert.match(render({job_id:'active',status:'RUNNING',metadata:{}}),/disabled=""/);
 assert.match(render({job_id:'child',status:'COMPLETED',metadata:{parent_job_id:'parent'}}),/disabled=""/);
 assert.doesNotMatch(render({job_id:'done',status:'COMPLETED',metadata:{}}),/disabled=""/);
});

test('drafts retain submission identity across reloads and tool isolation',()=>{
 saveDraft('demo/tool',{enabled:false,count:0},'durable-intent-123456');
 assert.deepEqual(loadDraft('demo/tool'),{enabled:false,count:0});assert.equal(loadDraft('other/tool'),null);
 const draft=JSON.parse(entries.get('caddforge:workbench:draft:/caddforge/:demo/tool'));
 assert.equal(draft.idempotency_key,'durable-intent-123456');
});

test('recorded networks render actual ligand identities and transformations',()=>{
 const network={nodes:[{id:'Ligand-A',smiles:'CC',charge:0},{id:'Ligand-B',smiles:'CO',charge:0}],edges:[{id:'edge-1',source:'Ligand-A',target:'Ligand-B',kind:'manual',scores:{mapping:.8}}]};
 const html=renderToStaticMarkup(createElement(NetworkResults,{network}));
 assert.match(html,/2 ligands/);assert.match(html,/1 transformations/);assert.match(html,/Ligand-A/);assert.match(html,/Ligand-B/);
});

test('submission intents work on HTTP hosts without randomUUID',()=>{
 const original=Object.getOwnPropertyDescriptor(globalThis,'crypto');
 try{Object.defineProperty(globalThis,'crypto',{configurable:true,value:{getRandomValues:array=>{array.fill(17);return array}}});assert.equal(module.createIntentId(),'11111111111111111111111111111111');}
 finally{Object.defineProperty(globalThis,'crypto',original);}
});

test('acknowledged submission clears only its own draft intent',()=>{
 saveDraft('demo/completed',{enabled:true},'completed-intent-123456');
 module.clearDraft('demo/completed','older-intent-123456');
 assert.deepEqual(loadDraft('demo/completed'),{enabled:true});
 module.clearDraft('demo/completed','completed-intent-123456');
 assert.equal(loadDraft('demo/completed'),null);
});


test('progress distinguishes measured stages, unknown work, stale ETA and task outcomes',()=>{
 const render=item=>renderToStaticMarkup(createElement(module.ProgressReport,{item}));
 const known=render({progress:{stage:'docking',percent:50,current:5,total:10,unit:'attempts',eta_seconds:120,failed:1,succeeded:4},children:{RUNNING:2,COMPLETED:3,FAILED:1},active:true});
 assert.match(known,/value="50"/);assert.match(known,/Stage ETA: 2 min/);assert.match(known,/1 failed/);assert.match(known,/Tasks: 4\/6 finished/);
 const unknown=render({progress:{stage:'quickrun',status:'running',percent:null,eta_seconds:null,eta_unavailable_reason:'Work total is unknown'},children:{},active:true});
 assert.match(unknown,/Current stage activity/);assert.doesNotMatch(unknown,/<progress[^>]*value=/);assert.match(unknown,/Work total is unknown/);
 const stale=render({progress:{stage:'production',stale:true,eta_seconds:300,eta_unavailable_reason:'Snapshot is stale'},children:{},active:true});
 assert.match(stale,/Snapshot is stale/);assert.doesNotMatch(stale,/5 min/);
});

test('engine stage ETAs render without a tool-specific component',()=>{
 const render=progress=>renderToStaticMarkup(createElement(module.ProgressReport,{item:{progress,children:{},active:true}}));
 const openbpmd=render({stage:'Replica 2 · production',percent:25,current:250,total:1000,unit:'steps',eta_seconds:120,eta_scope:'Current replica only'});
 assert.match(openbpmd,/Replica 2 · production/);assert.match(openbpmd,/Stage ETA: 2 min/);assert.match(openbpmd,/250\/1000 steps/);
 const abfe=render({stage:'Complex · repeat 1/2 · production',percent:75,eta_seconds:300,eta_kind:'maximum-duration'});
 assert.match(abfe,/ETA to stage maximum: 5 min/);
 const quiet=render({stage:'production',percent:75,eta_seconds:null,eta_unavailable_reason:'No recent engine measurements'});
 assert.match(quiet,/No recent engine measurements/);assert.doesNotMatch(quiet,/Stage ETA:/);
});

test('progress watcher polls active work, pauses while hidden and stops after terminal response',async()=>{
 const original={document:globalThis.document,fetch:globalThis.fetch,setTimeout:globalThis.setTimeout,clearTimeout:globalThis.clearTimeout};
 const callbacks=new Map(),timers=new Map();let seq=0,requests=0,terminal=false,updates=[];
 globalThis.document={hidden:false,addEventListener:(name,callback)=>callbacks.set(name,callback),removeEventListener:name=>callbacks.delete(name)};
 globalThis.setTimeout=(callback,delay)=>{const id=++seq;timers.set(id,{callback,delay});return id};globalThis.clearTimeout=id=>timers.delete(id);
 globalThis.fetch=async(url,options)=>{requests++;assert.match(url,/jobs\/progress$/);assert.deepEqual(JSON.parse(options.body).job_ids,['job']);return {ok:true,json:async()=>({items:{job:{progress:{stage:'calculation'},children:{},active:!terminal}}})}};
 const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve()};
 const close=module.watchJobProgress(['job','job'],value=>updates.push(value),()=>{});
 try{
  await flush();assert.equal(requests,1);assert.equal(timers.values().next().value.delay,5000);
  document.hidden=true;callbacks.get('visibilitychange')();assert.equal(timers.size,0);
  document.hidden=false;terminal=true;callbacks.get('visibilitychange')();await flush();assert.equal(requests,2);assert.equal(updates.length,2);assert.equal(timers.size,0);
 }finally{close();Object.assign(globalThis,original)}
});


test('cancel action follows all-descendant outcomes instead of presence of child IDs',()=>{
 const render=(status,statusCounts)=>renderToStaticMarkup(createElement(module.JobCancelButton,{
  job:{job_id:'parent',status,metadata:{child_job_ids:['cancelled-child']}},statusCounts,onClick(){}
 }));
 for(const status of ['CANCELLED','FAILED','COMPLETED']) {
  assert.equal(render(status,{CANCELLED:51,COMPLETED:2,FAILED:1}),'');
  assert.equal(render(status,undefined),'');
  assert.match(render(status,{CANCELLED:50,RUNNING:1}),/Cancel child tasks/);
  assert.match(render(status,{PENDING:1}),/Cancel child tasks/);
 }
 for(const status of ['PENDING','RUNNING']) assert.match(render(status,{}),/Cancel job/);
});
