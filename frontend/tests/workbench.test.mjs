import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

// Exercise shipped TypeScript and React controls directly, without test-only copies.
const bundle=await build({stdin:{contents:`
export * from './src/lib/extensions';
export * from './src/pages/ToolCatalogPage';
export * from './src/components/MolecularViewer';
export * from './src/components/StructuredSettings';export * from './src/components/MatrixResults';export * from './src/components/PreparationSetup';export * from './src/components/StructureResults';export * from './src/components/ResultActions';export * from './src/lib/computeProfiles';export * from './src/components/InputAlternatives';export {ExportDetails} from './src/components/ExportPanel';export * from './src/components/SeriesChart';export * from './src/lib/series';export * from './src/lib/ids';export * from './src/lib/theme';export * from './src/lib/molecular';export * from './src/lib/progress';export {ProgressReport} from './src/components/ProgressReport';export {JobCancelButton} from './src/components/JobCancelButton';export {DeleteJobButton,deleteJob} from './src/components/DeleteJobButton';export * from './src/lib/schema';export * from './src/lib/api';export * from './src/components/SchemaForm';export * from './src/components/WorkbenchUI';export {LigandMPNNEditor,updateLigandMPNNDraft} from './src/components/LigandMPNN';export {saveDraft,loadDraft,clearDraft} from './src/pages/JobBuilderPage';export {NetworkResults,resultCanvasGraph} from './src/components/AnalysisViews';export {renderToStaticMarkup} from 'react-dom/server';export {createElement} from 'react';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,platform:'node',format:'cjs'});
const entries=new Map();globalThis.window={__BASE_PATH__:'/caddforge'};
globalThis.sessionStorage={getItem:key=>entries.get(key)??null,setItem:(key,value)=>entries.set(key,value),removeItem:key=>entries.delete(key)};
globalThis.localStorage=globalThis.sessionStorage;
const common={exports:{}};
new Function('require','module','exports',bundle.outputFiles[0].text)(createRequire(import.meta.url),common,common.exports);
const module=common.exports;
const {resolveSchema,concrete,schemaDefault,configYaml,withBase,apiGet,saveDraft,loadDraft,SchemaField,NetworkResults,createElement,renderToStaticMarkup}=module;

test('schema guidance keeps the checkbox, help and advanced field errors accessible',()=>{
 const schema={type:'object',properties:{
  prioritize:{type:'boolean',title:'Prioritize an analogue',default:false,'x-widget':'checkbox',description:'Uses one ligand slot.'},
  bins:{type:'integer','x-advanced':true,'x-help':'Divide the measured range into bands.'},
 }};
 const html=renderToStaticMarkup(createElement(SchemaField,{name:'affinity',schema,root:schema,value:{},onChange(){},errors:[{loc:['affinity','bins'],msg:'Choose at least two bands.',type:'value_error'}]}));
 assert.match(html,/type="checkbox"/);
 assert.match(html,/aria-describedby="[^"]+-help"/);
 assert.match(html,/<details open="" class="advanced field full">/);
 assert.match(html,/aria-label="About Bins"/);
 assert.match(html,/Choose at least two bands/);
});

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
 context.molstar.TestUint8Array=vm.runInContext('Uint8Array',context);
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
 const choices=render({schema:{anyOf:[{type:'string',enum:['star']},{type:'null'}],'x-enum-labels':{star:'Star',__null:'Use planning preset'}},value:'star'});
 assert.match(choices,/Use planning preset/); assert.match(choices,/selected="">Star<\/option>/);
 const html=render({name:'complexes',schema:{type:'array',items:{type:'object',properties:{protein_pdb:{type:'string',format:'path'}}}},value:[{protein_pdb:'/protein.pdb'}],ports:[{config_field:'complexes',runtime_selector:'complexes[].protein_pdb',kind:'protein_structure'}]});
 assert.match(html,/Server path/);assert.match(html,/Previous job/);assert.match(html,/protein.pdb/);
});

test('setup labels preserve unit case in generated titles, nested fields and review labels',()=>{
 for(const [name,title,expected] of [
  ['production_ns','Production Ns','Production ns'],
  ['report_interval_ps','Report Interval Ps','Report Interval ps'],
  ['timestep_fs','Timestep Fs','Timestep fs'],
  ['cutoff_nm','Cutoff Nm','Cutoff nm'],
  ['energy_kj_mol','Energy Kj Mol','Energy kJ mol'],
  ['concentration_mM','Concentration Mm','Concentration mM'],
  ['distance_mm','Distance Mm','Distance mm'],
 ]){
  assert.equal(module.fieldLabel(name,title),expected);
  assert.equal(module.fieldLabel(name),expected);
  const html=renderToStaticMarkup(createElement(SchemaField,{name,schema:{type:'number',title},root:{},onChange:()=>{}}));
  assert.ok(html.includes(`>${expected}</label>`),html);
 }
 assert.equal(module.fieldLabel('energy_kj_mol','Energy (kJ/mol)'),'Energy (kJ/mol)');
 const html=renderToStaticMarkup(createElement(SchemaField,{name:'phases',schema:{type:'object',properties:{heating_ns:{type:'number',title:'Heating Ns'}}},root:{},value:{heating_ns:1},onChange:()=>{}}));
 assert.match(html,/>Heating ns<\/label>/);
 assert.doesNotMatch(html,/>Heating Ns<\/label>/);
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
 assert.match(html,/2 ligands/);assert.match(html,/1 transformations/);const graph=module.resultCanvasGraph(network);
 assert.deepEqual(graph.nodes.map(node=>node.ligand_id),['Ligand-A','Ligand-B']);
 assert.equal(graph.edges[0].edge_id,'edge-1');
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

test('actual PSF/XTC playback preserves bonds, atom order and frame changes',async()=>{
 const molstar=productionMolstar(),lib=molstar.lib;
 const plugin=new lib.plugin.PluginContext(lib.plugin.DefaultPluginSpec());await plugin.init();
 try {
  const model=await module.loadTrajectoryPreview(plugin,molstar,readFileSync('tests/fixtures/preview.psf','utf8'),new molstar.TestUint8Array(readFileSync('tests/fixtures/preview.xtc')),4,2);
  assert.equal(model.obj.data.atomicHierarchy.atoms._rowCount,4);
  assert.ok(Math.abs(model.obj.data.atomicConformation.x[1]-1)<.001);
  await module.setTrajectoryFrame(plugin,model,1);
  const updated=plugin.state.data.cells.get(model.ref).obj.data;
  assert.ok(Math.abs(updated.atomicConformation.x[1]-2)<.001);
  const structure=lib.structure.Structure.ofModel(updated);
  assert.equal(structure.units.reduce((n,u)=>n+u.bonds.edgeCount,0),3);
 } finally {plugin.dispose();}
});

test('conditional groups retain hidden values and require all exact conditions',()=>{
 const draft={system_preparation_mode:'solvate',padding:1.2,prepared_box_margin:.4,barostat:'isotropic'};
 const original=JSON.stringify(draft);
 assert.equal(module.fieldGroupVisible({show_when:{system_preparation_mode:'prepared'}},draft),false);
 assert.equal(module.fieldGroupVisible({show_when:{system_preparation_mode:'solvate',barostat:'isotropic'}},draft),true);
 assert.equal(module.fieldGroupVisible({show_when:{system_preparation_mode:'solvate',barostat:'membrane'}},draft),false);
 assert.equal(JSON.stringify(draft),original);
});


test('replica plot selection renders one group at a time',()=>{
 const series=['first','second'].map(group=>({group,label:group,x_label:'Time',x_unit:'ns',y_label:'RMSD',y_unit:'Å',csv:'/data.csv',points:[[0,0,0],[1,1,0]]}));
 const html=renderToStaticMarkup(createElement(module.SeriesResults,{series}));
 assert.ok(html.includes('aria-label="Plot group"'));
 assert.equal((html.match(/role="img"/g)||[]).length,1);
 assert.ok(html.includes('aria-label="first;'));
 assert.ok(!html.includes('aria-label="second;'));
});


test('trajectory chart titles omit repeated source identities, including legacy job labels',()=>{
 const job='374e02db7b3d4739ba7a2775b1a0030b';
 const series={group:job,label:`${job} · Potential energy`,x_label:'Time',x_unit:'ns',y_label:'Potential energy',y_unit:'kJ/mole',csv:'/data.csv',points:[[0,-10,0],[1,-9,0]]};
 assert.equal(module.seriesPlotTitle(series),'Potential energy');
 assert.equal(module.seriesPlotTitle({...series,group:undefined}),'Potential energy');
 assert.equal(module.seriesPlotTitle({...series,label:'User-selected energy comparison'}),'User-selected energy comparison');
 const html=renderToStaticMarkup(createElement(module.SeriesChart,{series}));
 assert.ok(html.includes('>Potential energy</h3>'));
 assert.ok(html.includes('title="'+series.label+'"'),'full source label remains available on hover');
 assert.ok(html.includes('aria-label="Inspect Potential energy plot"'));
 assert.ok(html.includes('aria-label="Expand Potential energy plot"'));
 assert.ok(html.includes('aria-haspopup="dialog"'));
 assert.ok(html.includes('aria-label="Download Potential energy CSV"'));
});

test('expanded charts reuse the recorded samples, units and restart segments in a wide dialog',()=>{
 const series={label:'replica · RMSD',group:'replica',x_label:'Time',x_unit:'ns',y_label:'RMSD',y_unit:'Å',csv:'/data.csv',points:[[0,0,0],[1,1,0],[.5,2,1],[1.5,3,1]]};
 const chart=renderToStaticMarkup(createElement(module.SeriesPlot,{series}));
 const expanded=renderToStaticMarkup(createElement(module.ExpandedSeriesChart,{series,onClose(){},onDownload(){}}));
 assert.ok(expanded.includes('class="modal plot-modal"'));
 assert.ok(expanded.includes('role="dialog" aria-modal="true" aria-label="RMSD"'));
 const svg=html=>html.match(/<svg class="series-plot"[\s\S]*?<\/svg>/)?.[0];
 assert.ok(svg(chart));
 assert.equal(svg(expanded),svg(chart),'large view uses precisely the same chart and sampled data');
 assert.equal((chart.match(/<polyline/g)||[]).length,2,'restart segments remain separate');
 assert.ok(expanded.includes('Time (ns)'));
 assert.ok(expanded.includes('RMSD (Å)'));
 assert.ok(expanded.includes('Download full CSV'));
 assert.ok(expanded.includes('aria-label="Close dialog"'));
});

test('empty charts show an explicit message without invalid axis values',()=>{
 const series={label:'RMSD',x_label:'Time',x_unit:'ns',y_label:'RMSD',y_unit:'Å',csv:'/data.csv',points:[]};
 const html=renderToStaticMarkup(createElement(module.SeriesPlot,{series}));
 assert.ok(html.includes('No finite samples'));
 assert.ok(!/Infinity|NaN/.test(html));
});

test('inspection finds every recorded sample, including points without visible markers',()=>{
 const samples=Array.from({length:4000},(_,i)=>[i,Math.sin(i/100),0]);
 const geometry=module.seriesGeometry(samples);
 assert.equal(geometry.points.length,4000);
 assert.equal(geometry.paths.length,1);
 for(const index of [0,1,1599,3999]){
  assert.equal(module.nearestSeriesPoint(geometry,geometry.points[index]),index);
  assert.equal(geometry.points[index].sample,samples[index],'original values are retained');
 }
 assert.equal(module.nearestSeriesPoint(geometry,{x:99,y:100}),null,'axis labels are outside the inspectable area');
 assert.equal(module.nearestSeriesPoint(geometry,{x:400,y:246}),null);
 assert.equal(module.nearestSeriesPoint(geometry,null),null);
 assert.equal(module.nearestSeriesPoint(geometry,{x:NaN,y:100}),null);
});

test('inspection distinguishes overlapping segments, unsorted x-values and repeated coordinates',()=>{
 const geometry=module.seriesGeometry([[0,0,0],[2,1,0],[1,2,0],[0,3,1],[2,4,1],[2,4,2]]);
 assert.equal(geometry.multipleSegments,true);
 assert.equal(geometry.paths.length,3,'each segment has a separate path');
 assert.equal(module.nearestSeriesPoint(geometry,geometry.points[2]),2,'unsorted values are not searched as a sorted timeline');
 assert.equal(module.nearestSeriesPoint(geometry,geometry.points[3]),3,'y-value resolves overlapping x-values');
 assert.equal(module.nearestSeriesPoint(geometry,geometry.points[5]),4,'first sample wins an exact tie deterministically');
 const pair=module.seriesGeometry([[0,0,0],[2,2,0]]);
 assert.equal(module.nearestSeriesPoint(pair,{x:500,y:100}),1,'selects a recorded point rather than interpolating');
 assert.deepEqual(pair.points[1].sample,[2,2,0]);
 const repeats=module.seriesGeometry([[0,0,0],[1,1,1],[2,2,0]]);
 assert.equal(repeats.paths.length,3,'a return to an earlier segment does not bridge the intervening segment');
});

test('single samples, constant axes and extreme finite ranges have inspectable geometry',()=>{
 for(const samples of [[[8,-3,0]],[[8,-3,0],[8,-3,0]],[[-Number.MAX_VALUE,-Number.MAX_VALUE,0],[Number.MAX_VALUE,Number.MAX_VALUE,0]]]){
  const geometry=module.seriesGeometry(samples);
  assert.ok(geometry.points.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)));
  assert.equal(module.nearestSeriesPoint(geometry,geometry.points[0]),0);
 }
 const single=module.seriesGeometry([[8,-3,0]]).points[0];
 assert.equal(single.x,(module.SERIES_BOUNDS.left+module.SERIES_BOUNDS.right)/2);
 assert.equal(single.y,(module.SERIES_BOUNDS.top+module.SERIES_BOUNDS.bottom)/2);
 assert.equal(module.seriesGeometry([]),null);
 assert.equal(module.seriesGeometry([[NaN,2,0],[2,Infinity,0]]),null);
});

test('pointer conversion respects scaling, letterboxing, translation and rotated SVGs',()=>{
 const geometry=module.seriesGeometry([[0,0,0],[1,1,0]]),point=geometry.points[1];
 const scaled={getScreenCTM:()=>({inverse:()=>({a:.5,b:0,c:0,d:.5,e:-50,f:-120})})};
 assert.deepEqual(module.clientToSeriesPosition(scaled,point.x*2+100,point.y*2+240),{x:point.x,y:point.y});
 assert.equal(module.nearestSeriesPoint(geometry,module.clientToSeriesPosition(scaled,point.x*2+100,point.y*2+240)),1);
 assert.equal(module.nearestSeriesPoint(geometry,module.clientToSeriesPosition(scaled,point.x*2+100,240)),null,'letterbox area is not part of the plot');
 const rotated={getScreenCTM:()=>({inverse:()=>({a:0,b:-.5,c:.5,d:0,e:-50,f:250})})};
 assert.deepEqual(module.clientToSeriesPosition(rotated,500-2*point.y,100+2*point.x),{x:point.x,y:point.y});
 assert.equal(module.clientToSeriesPosition({getScreenCTM:()=>null},0,0),null);
 assert.equal(module.clientToSeriesPosition({getScreenCTM(){throw new Error('Detached SVG')}},0,0),null);
 assert.equal(module.clientToSeriesPosition({getScreenCTM:()=>({inverse:()=>({a:NaN,b:NaN,c:NaN,d:NaN,e:NaN,f:NaN})})},0,0),null);
});

test('keyboard inspection follows supplied sample order and stays within its bounds',()=>{
 const index=module.seriesKeyboardIndex;
 assert.equal(index('ArrowRight',null,4000),0);
 assert.equal(index('ArrowLeft',null,4000),3999);
 assert.equal(index('ArrowRight',3999,4000),3999);
 assert.equal(index('ArrowLeft',0,4000),0);
 assert.equal(index('ArrowRight',2,6),3);
 assert.equal(index('ArrowLeft',2,6),1);
 assert.equal(index('Home',20,4000),0);
 assert.equal(index('End',20,4000),3999);
 assert.equal(index('ArrowRight',null,1),0);
 assert.equal(index('Home',null,0),null);
 assert.equal(index('Tab',1,3),null,'unhandled focus navigation remains native');
 assert.equal(index('Escape',1,3),null,'Escape remains available to the modal');
});

test('inspection preserves numeric precision, arbitrary axes, units and segment identity',()=>{
 const series={label:'Ligand comparison',x_label:'Compound index',x_unit:'',y_label:'Score',y_unit:'kcal/mol',points:[[1e-9,-12.345678901234567,0],[1e12,2,2]],csv:'/scores.csv'};
 const geometry=module.seriesGeometry(series.points);
 assert.deepEqual(module.seriesPointDetails(series,geometry.points[0],true),['Compound index: 1e-9','Score: -12.345678901234567 kcal/mol','Segment 1']);
 assert.deepEqual(module.seriesPointDetails(series,geometry.points[1],true),['Compound index: 1000000000000','Score: 2 kcal/mol','Segment 3']);
 assert.equal(module.seriesPointDetails(series,geometry.points[0],false).length,2);
 const html=renderToStaticMarkup(createElement(module.SeriesPlot,{series}));
 assert.ok(html.includes('Compound index versus Score (kcal/mol)'));
 assert.ok(!html.includes('restart'),'shared inspection assumes no scientific meaning for segments');
});

test('tooltip placement stays within wide, compact and resized chart containers',()=>{
 for(const [width,height,tw,th] of [[760,320,240,110],[1440,650,240,110],[240,100,232,92]]){
  for(const anchor of [{x:0,y:0},{x:width,y:0},{x:width,y:height},{x:0,y:height},{x:width/2,y:height/2}]){
   const pos=module.seriesTooltipPosition(anchor,{width,height},{width:tw,height:th});
   assert.ok(pos.left>=4&&pos.top>=4);
   assert.ok(pos.left+tw<=width-4&&pos.top+th<=height-4);
  }
 }
 const right=module.seriesTooltipPosition({x:750,y:250},{width:760,height:320},{width:200,height:100});
 assert.ok(right.left<750-200,'tooltip flips to the left near the right edge');
});

test('shared chart inspection is focusable and does not nest interactive elements',()=>{
 const series={label:'Metric',x_label:'Index',x_unit:'',y_label:'Value',y_unit:'',csv:'/data.csv',points:[[0,0,0],[1,1,0]]};
 const html=renderToStaticMarkup(createElement(module.SeriesChart,{series}));
 assert.match(html,/role="group" aria-roledescription="interactive plot"[^>]*tabindex="0"/);
 assert.ok(html.includes('Use Left and Right arrow keys'));
 assert.ok(html.includes('Click, press Enter or Space'));
 assert.ok(html.includes('role="status" aria-live="polite" aria-atomic="true"'));
 assert.ok(!html.includes('<button type="button" class="series-plot-trigger"'),'chart focus target is separate from expansion buttons');
 const expanded=renderToStaticMarkup(createElement(module.ExpandedSeriesChart,{series,onClose(){},onDownload(){}}));
 assert.ok(expanded.includes('Tap the plot to inspect a sample'));
 assert.ok(expanded.includes('Sampled display'));
 assert.ok(expanded.includes('Download full CSV'));
});


test('shared export panel distinguishes optional publication from scientific execution', () => {
 const report={state:'retrying',destination:'/synthetic/export',verified_files:3,total_files:7,
  pending_components:['replica_2'],error:'Input/output error',next_retry_at:12345,attempts:2};
 const html=renderToStaticMarkup(createElement(module.ExportDetails,{report,working:false,error:null,onRetry(){}}));
 assert.match(html,/3 \/ 7 files verified/);assert.match(html,/Input\/output error/);
 assert.match(html,/replica_2/);assert.match(html,/does not rerun the calculation/);
 assert.match(html,/disabled/);assert.match(html,/Next automatic retry/);
 const resolved=renderToStaticMarkup(createElement(module.ExportDetails,{report:{...report,state:'needs_attention',next_retry_at:null},working:false,error:null,onRetry(){}}));
 assert.match(resolved,/Retry export/);assert.doesNotMatch(resolved,/disabled/);
});


test('input alternatives preserve inactive draft values without submitting both branches',()=>{
 const choice={id:'system',title:'System',alternatives:[{title:'Protein',fields:['protein']},{title:'Complex',fields:['complex','ligand']}]};
 const initial={protein:'protein.pdb',complex:null,ligand:null};
 assert.equal(module.selectedInputAlternative(choice,initial),0);
 const switched={...initial,...module.chooseInputAlternative(choice,initial,1)};
 assert.equal(switched.protein,undefined);
 switched.complex='complex.pdb';switched.ligand='ligand.sdf';
 const restored={...switched,...module.chooseInputAlternative(choice,switched,0)};
 assert.equal(restored.protein,'protein.pdb');assert.equal(restored.complex,undefined);
 assert.equal(module.selectedInputAlternative(choice,{protein:'a',complex:'b'}),-1);
});

test('shared confidence bands preserve support gaps and exact recorded bounds',()=>{
 const series={label:'Free energy',x_label:'CV',x_unit:'nm',y_label:'Free energy',y_unit:'kJ/mol',
  points:[[0,1,0],[1,2,0],[3,4,1]],confidence_interval:[[0,2],[1,3],[2,6]],csv:'/data'};
 const geometry=module.seriesGeometry(series.points,series.confidence_interval);
 assert.equal(geometry.bands.length,2);assert.equal(geometry.minY,0);assert.equal(geometry.maxY,6);
 assert.match(module.seriesPointDetails(series,geometry.points[0],true).join(' '),/Recorded interval: 0 – 2 kJ\/mol/);
});


test('preparation controls reuse required chemistry fields and show explicit inherited or separate compute',()=>{
 const provider={title:'Fix Structure',schema:{type:'object',required:['forcefields'],properties:{forcefields:{type:'array',items:{type:'string'}},protonation_policy:{type:'string'},termini_policy:{type:'string'},backend:{type:'string'},slurm_cpus_per_task:{type:'integer'}}},defaults:{protonation_policy:'preserve',termini_policy:'charged'},inputs:[],compute_fields:['backend','slurm_cpus_per_task'],managed_fields:[]};
 const descriptor={tool_id:'md/plain-md',title:'Plain MD',preparations:[{id:'repair',title:'Prepare structure',available:true,target_field:'system_pdb_path',provider_input_field:'input_pdb',provider}]};
 const render=(state,extra={})=>renderToStaticMarkup(createElement(module.PreparationSetup,{descriptor,config:{system_pdb_path:'synthetic.pdb',backend:'slurm',slurm_cpus_per_task:8,__gui_preparations:state},onChange(){},onBusy(){},errors:[],...extra}));
 const disabled=render({});assert.match(disabled,/Prepare with Fix Structure before Plain MD/);assert.doesNotMatch(disabled,/Configure preparation/);
 const enabled={repair:{enabled:true,config:{forcefields:['amber14-all.xml']},compute:null}};
 const setup=render(enabled);assert.match(setup,/Configure preparation/);assert.match(setup,/amber14-all.xml/);assert.match(setup,/Ligands and cofactors are left untouched/);assert.doesNotMatch(setup,/Slurm Cpus Per Task/);
 const inherited=render(enabled,{compute:true});assert.match(inherited,/checked=""/);assert.match(inherited,/including GPU requests/);assert.doesNotMatch(inherited,/Choose a profile/);
 const separate=render({repair:{...enabled.repair,compute:{backend:'local'}}},{compute:true});assert.match(separate,/Choose a profile/);assert.match(separate,/value="local"/);
 const review=render(enabled,{review:true});assert.match(review,/calculation starts after successful repair and verified publication/);assert.match(review,/Same compute settings as calculation/);
});

test('static structures load on demand and large downstream action sets remain compact',()=>{
 const structures=[{label:'Supplied structure',url:'/input',format:'pdb',name:'input.pdb'},{label:'Prepared structure',url:'/prepared',format:'pdb',name:'prepared.pdb'}];
 const html=renderToStaticMarkup(createElement(module.StructureResults,{structures}));
 assert.match(html,/View supplied structure/);assert.match(html,/View prepared structure/);assert.doesNotMatch(html,/Loading|iframe|canvas/);
 const actions=Array.from({length:6},(_,i)=>({id:String(i),title:'Use in tool '+i}));
 const markup=renderToStaticMarkup(createElement(module.ResultActions,{actions,busy:false,onAction(){}}));
 assert.match(markup,/Choose a tool/);assert.equal((markup.match(/<button/g)||[]).length,1);assert.match(markup,/disabled=""/);
 entries.set('caddforge:compute-profiles',JSON.stringify([{name:'My profile',config:{backend:'local'}}]));
 assert.equal(module.computeProfiles().at(-1).name,'My profile');entries.delete('caddforge:compute-profiles');
});


test('structured protocol settings render typed unit controls without replacing raw overrides',()=>{
 const fields=[{path:'simulation.duration',label:'Production length',group:'Alchemical sampling',schema:{type:'number'},unit:'nanosecond',default:'2.0 nanosecond',value:'2.0 nanosecond',common:true,changed:false},
 {path:'engine.enabled',label:'Enable feature',group:'Engine',schema:{type:'boolean'},unit:null,default:false,value:false,common:true,changed:false},
 {path:'box',label:'Box size',group:'Advanced box',schema:{anyOf:[{type:'array',items:{type:'number'}},{type:'null'}]},unit:'nanometer',default:null,value:{val:[30,30,30],unit:'angstrom'},common:true,changed:true}];
 const config={overrides:{'simulation.duration':'2 nanosecond','engine.enabled':false}},original=JSON.stringify(config);
 const html=renderToStaticMarkup(createElement(module.SettingsControls,{descriptor:{schema:{properties:{overrides:{type:'object'}}}},config,onChange:()=>{},onBusy:()=>{},errors:[],spec:{config_field:'overrides',title:'Simulation settings',managed_fields:[]},catalog:{engine_name:'Example engine',engine_version:'1.2',source:'installed',warnings:[],fields}}));
 assert.match(html,/Production length \(ns\)/);assert.doesNotMatch(html,/Production length \(Ns\)/);
 assert.match(html,/Example engine 1.2/);assert.match(html,/Find an advanced setting/);
 assert.match(html,/Only changed settings/);assert.match(html,/Details and default/);assert.equal((html.match(/>Changed<\/span>/g)||[]).length,1);
 assert.match(html,/<option value="false" selected="">Disabled/);
 assert.match(html,/Unit: angstrom/);assert.match(html,/value="30"/);
 assert.equal(JSON.stringify(config),original);
});

test('lambda schedules and matrix heatmaps expose linked counts and exact recorded values',()=>{
 const fields=['Electrostatics','Van der Waals','Restraints'].map((label,i)=>({path:String(i),label}));
 const schedule=renderToStaticMarkup(createElement(module.LambdaSchedule,{title:'Complex lambda schedule',fields,values:[[0,1],[0,1],[0,1]],onChange:()=>{}}));
 assert.match(schedule,/2 lambda windows \/ replicas/);assert.match(schedule,/Apply table and replica count/);
 const heatmap=renderToStaticMarkup(createElement(module.MatrixResults,{matrices:[{label:'Overlap',rows:['64'],columns:['0','1'],values:[[.123456789,null]],csv:'/test.csv',row_offset:64,column_offset:0,total_rows:100,total_columns:2}],onPage:()=>{}}));
 assert.match(heatmap,/Row 64, column 0: 0.123456789/);assert.match(heatmap,/Row 64, column 1: Unavailable/);
 assert.match(heatmap,/Download complete CSV/);assert.match(heatmap,/More rows/);
});


test('protocol setup initially exposes only key controls and keeps changed advanced values discoverable',()=>{
 const primary=['Repeats','Complex production','Solvent production','Temperature'].map((label,index)=>({path:`primary.${index}`,label,group:'Sampling',schema:{type:'number'},unit:null,default:1,value:1,common:true,changed:false}));
 const secondary={path:'equilibration.duration',label:'Equilibration duration',group:'Pre-equilibration',schema:{type:'number'},unit:null,default:2,value:3,common:false,changed:true};
 const schedule=['lambda.elec','lambda.vdw','lambda.restraints'].map(path=>({path,label:path,group:'Lambda',schema:{type:'array',items:{type:'number'}},unit:null,default:[0,1],value:[0,1],common:false,changed:false}));
 const count={path:'replicas',label:'Replicas',group:'Lambda',schema:{type:'integer'},unit:null,default:2,value:2,common:false,changed:false};
 const html=renderToStaticMarkup(createElement(module.SettingsControls,{descriptor:{schema:{properties:{overrides:{type:'object'}}}},config:{overrides:{}},onChange:()=>{},onBusy:()=>{},errors:[],spec:{config_field:'overrides',title:'Simulation settings',managed_fields:[]},catalog:{engine_version:'1.2',source:'installed',warnings:[],fields:[...primary,secondary,...schedule,count],schedules:[{title:'Lambda schedule',fields:schedule.map(field=>field.path),count_field:'replicas'}]}}));
 // Native details hide their whole subtree, including search, JSON and schedule controls.
 const hidden=[],visible=[];
 for(const match of html.matchAll(/<\/?details\b[^>]*>|<(?:input|select|textarea)\b[^>]*>/g)){
  const tag=match[0];
  if(tag.startsWith('</details'))hidden.pop();
  else if(tag.startsWith('<details'))hidden.push(!/\sopen(?:=|\s|>)/.test(tag));
  else if(!hidden.some(Boolean))visible.push(tag);
 }
 assert.equal(visible.length,4);
 assert.match(html,/<details class="advanced"><summary>Advanced simulation settings · 1 changed/);
 assert.match(html,/1 advanced setting differs from defaults/);assert.match(html,/Review changes/);
 assert.match(html,/Equilibration duration/);assert.match(html,/Lambda schedule/);assert.match(html,/Custom overrides \/ JSON/);
});


test('molecular alignment displays both exact SDF models with distinct representations',async()=>{
 const molstar=productionMolstar(),lib=molstar.lib;
 const plugin=new lib.plugin.PluginContext(lib.plugin.DefaultPluginSpec());await plugin.init();
 try{
  const reference=await module.parseSceneStructure(plugin,ligandSdf,'sdf');
  const candidate=await module.parseSceneStructure(plugin,ligandSdf.replace('3.0000','5.0000'),'sdf');
  const scene=await module.combineSceneStructures(plugin,molstar,[reference,candidate]);
  await module.representAlignment(plugin,[reference,candidate],false);
  assert.equal(scene.obj.data.models.length,2);
  assert.equal(reference.obj.data.units[0].conformation.x(0),3);
  assert.equal(candidate.obj.data.units[0].conformation.x(0),5);
  const colors=[...plugin.state.data.cells.values()].filter(cell=>cell.transform.params?.colorTheme?.name==='uniform').map(cell=>cell.transform.params.colorTheme.params.value);
  assert.ok(colors.includes(0xaaaaaa));assert.ok(colors.includes(0x4eb8db));
 }finally{plugin.dispose();}
});

test('installed resources replace path controls and allow resetting imported overrides',()=>{
 const schema={type:'object',properties:{
  weights:{anyOf:[{type:'string',format:'path'},{type:'null'}],
   'x-caddforge-resource':{role:'weights',host_source:'installed example model'}},
  count:{type:'integer'}
 }};
 const render=weights=>renderToStaticMarkup(createElement(SchemaField,{
   name:'generation',schema,root:schema,value:{weights},onChange(){},
   ports:[{config_field:'generation',runtime_selector:'generation.weights',kind:'file'}]
 }));
 assert.match(render(null),/Provided by .*installed example model/);
 assert.match(render(null),/Count/);
 assert.doesNotMatch(render(null),/Upload|Reset|Previous job/);
 assert.match(render('custom.pt'),/Reset Weights/);
 assert.doesNotMatch(render('custom.pt'),/custom.pt|Upload/);
});

test('installed resources recognize non-null scalar and list defaults', () => {
    for (const [expected, override] of [['engine', 'custom'], [[], ['custom']]]) {
        const schema = {default: expected, 'x-caddforge-resource': {role:'engine', host_source:'installation'}};
        const render = value => renderToStaticMarkup(createElement(SchemaField, {
            name:'engine', schema, root:schema, value, onChange(){}, ports:[]
        }));
        assert.doesNotMatch(render(structuredClone(expected)), /Reset/);
        assert.match(render(override), /Reset/);
        assert.match(render(null), /Reset/);
    }
});

test('coupled schedules preserve the declared column count',()=>{
 for(const width of [3,6]){
  const row=Array.from({length:width},(_,i)=>i%2);
  assert.deepEqual(module.parseLambdaTable(row.join(', ')+'\n'+row.join('\t'),width),[row,row]);
  for(const invalid of [row.slice(1).join(','),row.join(',')+',0',row.join(',')+',',row.join(',,'),'',row.join(',')+'\n1']){
   assert.equal(module.parseLambdaTable(invalid,width),null);
  }
  const fields=row.map((_,i)=>({path:String(i),label:'Component '+i}));
  const html=renderToStaticMarkup(createElement(module.LambdaSchedule,{title:'Complex',fields,values:row.map(()=>[0,1]),onChange:()=>{}}));
  assert.equal((html.match(/<polyline/g)||[]).length,width);
  assert.equal((html.match(/type="number"/g)||[]).length,2*width);
 }
});

test('a linked job input only changes its declared fields and clears stale companions', () => {
 const {inputPatch}=module;
 const port={config_field:'source',kind:'file',previous_job:{endpoint:'/api/v1/ext/demo/downloads',
   label:'Downloaded structure',search_hint:'Find by ID',linked_fields:['receipt','digest','selection','kind','pae']}};
 const defaults={receipt:null,digest:null,selection:{},kind:'experimental',pae:null};
 const previous={source:'model.cif',receipt:'model.json',pae:'pae.json',digest:'old',kind:'predicted',
   selection:{chains:['A']},__gui_source_job_ids:['old-job'],backend:'slurm'};
 const result={source:'new.cif',receipt:'new.json',digest:'new',__gui_source_job_ids:['new-job'],backend:'local'};
 const next=inputPatch('source',result.source,port,previous,defaults,result);
 assert.deepEqual(next,{...defaults,source:'new.cif',receipt:'new.json',digest:'new',__gui_source_job_ids:['new-job']});
 assert.equal({...previous,...next}.backend,'slurm');
 assert.deepEqual(inputPatch('source','local.pdb',port,next,defaults),
   {...defaults,source:'local.pdb',__gui_source_job_ids:[]});
 assert.deepEqual(inputPatch('source','local2.pdb',port,{...defaults,kind:'modelled'},defaults),{source:'local2.pdb'});
 assert.deepEqual(inputPatch('source','x.pdb',undefined,previous,defaults),{source:'x.pdb'});
 const schema={type:'string',format:'path'};
 const field=(p,fromJob=false)=>renderToStaticMarkup(createElement(SchemaField,{
   name:'source',schema,root:schema,value:'new.cif',port:p,fromJob,onChange(){}
 }));
 assert.match(field(port,true),/aria-label="Downloaded structure"/);
 assert.match(field(port),/Previous job/);
 assert.match(field(port),/Upload/);
 assert.match(field(port),/Server path/);
 assert.doesNotMatch(field({...port,previous_job:false}),/Previous job/);
});

test('a native workspace needs a matching installed extension and visible tools', () => {
 const {catalogTabs,catalogShortcuts}=module;
 const tab={path:'/structure',label:'Structure',module:'catalog',icon:'molecule'};
 const ext={plugin_id:'structure',nav_items:[tab],remote_entry:null};
 const inspect={tool_id:'structure/inspect'}, prepare={tool_id:'structure/prepare'};
 const md={tool_id:'md/fix-structure'}, prefix={tool_id:'structure-other/model'};
 const tools=[inspect,prepare,md,prefix];
 assert.deepEqual(catalogTabs([],tools),[]);
 assert.deepEqual(catalogTabs([ext],[md,prefix]),[]);
 assert.deepEqual(catalogTabs([{...ext,remote_entry:'/static/remote.js'}],tools),[]);
 for (const item of [{module:'default'},{label:' '},{path:'/jobs'},{path:'/structure/inspect'}]) {
   assert.deepEqual(catalogTabs([{...ext,nav_items:[{...tab,...item}]}],tools),[]);
 }
 const jobs={plugin_id:'jobs',nav_items:[{...tab,path:'/jobs'}]};
 assert.deepEqual(catalogTabs([jobs],[{tool_id:'jobs/run'}]),[]);
 const second={path:'/another',module:'catalog',label:'Another',order:5};
 assert.deepEqual(catalogTabs([ext,ext,{plugin_id:'another',nav_items:[second]}],
   [...tools,{tool_id:'another/run'}]),[second,tab]);
 assert.deepEqual(catalogShortcuts(tools,[]),tools);
 assert.deepEqual(catalogShortcuts(tools,[tab]),[md,prefix,inspect,prepare]);
 assert.deepEqual(catalogShortcuts(tools,[tab],tab),[inspect,prepare]);
});

test('workspace categories and specialist lists apply only to their own tools', () => {
 const {catalogCategories,secondaryTools,catalogShortcuts}=module;
 const tab={path:'/structure',catalog_groups:{
   'Folding & co-folding':{},'Structure preparation':{featured:['structure/prepare']},'Missing':{}
 }};
 const prepare={tool_id:'structure/prepare',category:'Structure preparation'};
 const specialist={tool_id:'structure/derive',category:prepare.category};
 const md={tool_id:'md/fix-structure',category:prepare.category};
 const other={tool_id:'structure-other/check',category:prepare.category};
 const fold={tool_id:'structure/databases',category:'Folding & co-folding'};
 const future={tool_id:'structure/new',category:'Future'};
 const tools=[md,other,specialist,prepare,fold,future];
 assert.deepEqual(catalogCategories(tools,tab),[fold.category,prepare.category,future.category]);
 assert.deepEqual(catalogCategories(tools,{path:'/structure'}),[]);
 assert.deepEqual([...secondaryTools(tools,[tab])],[specialist.tool_id]);
 assert.deepEqual(catalogShortcuts(tools,[tab],tab,fold.category),[fold]);
});

test('the native tab and all-tools page share the same saved draft and controls', () => {
 const tool={tool_id:'structure/inspect',title:'Inspect structure',category:'Structure preparation',icon:'eye',description:'Review the model.'};
 const page=title=>renderToStaticMarkup(createElement(module.ToolCatalogPage,{tools:[tool],title,onNavigate(){}}));
 assert.match(page('Structure'),/<h1>Structure<\/h1>/);
 assert.match(page('Structure'),/aria-pressed="true">All tools/);
 assert.match(page('Structure'),/>\s*Configure</);
 saveDraft(tool.tool_id,{job_name:'same job'},'shared-intent','shared-draft');
 assert.match(page('Structure'),/>\s*Continue draft</);
 assert.match(page(),/<h1>Choose a tool<\/h1>/);
 assert.match(page(),/>\s*Continue draft</);
 module.clearDraft(tool.tool_id,'shared-intent');
});

test('the molecular viewer identifies previews separately from recorded artifacts', () => {
 const preview={title:'Site A:2',description:'Proposed changes only',showHydrogens:true,
   structures:[{label:'Parent',mmcif:'data_original'},{label:'Proposal',mmcif:'data_proposed'}]};
 const html=renderToStaticMarkup(createElement(module.MolecularViewer,{preview}));
 assert.match(html,/aria-label="Displayed coordinates"/);
 assert.match(html,/>Proposal</);
 assert.match(html,/Proposed changes only/);
 assert.match(html,/type="checkbox" checked=""/);
 assert.doesNotMatch(html,/data_original|data_proposed|Recorded structure coordinates|iframe/);
 const recorded=renderToStaticMarkup(createElement(module.MolecularViewer,{structure:{
   label:'Model',url:'/api/v1/artifacts/model',name:'example.cif',format:'mmcif'}}));
 assert.match(recorded,/Recorded structure coordinates/);
 assert.doesNotMatch(recorded,/Displayed coordinates/);
});

test('LigandMPNN selections are bound to their input and operation',()=>{
 const before={bundle:'first.zip',residues:['A:21'],expected_sha256:'abcd',operation:'design',pack_side_chains:true};
 const changed={...before,bundle:'second.zip'};
 module.updateLigandMPNNDraft(before,changed);
 assert.deepEqual(changed.residues,[]);
 assert.equal(changed.expected_sha256,undefined);
 const score={...before,operation:'score',variants:'variants.fa'};
 module.updateLigandMPNNDraft(before,score);
 assert.equal(score.pack_side_chains,false);
 assert.deepEqual(score.residues,before.residues);
 const design={...score,operation:'design'};
 module.updateLigandMPNNDraft(score,design);
 assert.equal(design.variants,undefined);
 const html=renderToStaticMarkup(createElement(module.LigandMPNNEditor,{config:{},onChange(){}}));
 assert.match(html,/coordinate file or prepared package/);
});
