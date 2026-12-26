import React, {useEffect, useRef, useState} from 'react';
import {postJson} from '../lib/api';
import type {ConfigData, FieldError, Schema, ToolDescriptor} from '../lib/types';
import {SchemaField} from './SchemaForm';
import {Button, Notice} from './WorkbenchUI';

type Setting={path:string;label:string;group:string;schema:Schema;unit:string|null;value:unknown;default:unknown;changed:boolean;common:boolean;description?:string};
export type SettingsCatalogue={engine_name?:string;engine_version:string;source:string;warnings:string[];fields:Setting[];schedules?:{title:string;fields:string[];count_field:string}[]};
const quantity=(value:unknown)=>{
    const object=value&&typeof value==='object'?value as {val?:unknown;unit?:string}:null;
    return String(object&&typeof object.val==='number'?`${object.val} ${object.unit}`:value??'').match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s+(.+)$/i);
};
const prettyUnit=(unit:string)=>({nanosecond:'ns',picosecond:'ps',femtosecond:'fs',nanometer:'nm',kelvin:'K',bar:'bar',kilocalorie_per_mole:'kcal/mol',kilojoule_per_mole:'kJ/mol'}[unit]||unit);
const has=(value:object,key:string)=>Object.prototype.hasOwnProperty.call(value,key);
const same=(a:unknown,b:unknown)=>{
    const left=quantity(a),right=quantity(b);
    if(left&&right&&left[2]===right[2])return Number(left[1])===Number(right[1]);
    return JSON.stringify(a)===JSON.stringify(b);
};

/** Structured dictionary controls are shared; plugins own settings and validation. */
export function StructuredSettings({descriptor,config,onChange,onBusy,errors}:{descriptor:ToolDescriptor;config:ConfigData;onChange:(patch:ConfigData)=>void;onBusy:(busy:boolean)=>void;errors:FieldError[]}) {
    return <>{descriptor.settings?.map(spec=><SettingsMapping key={spec.config_field} {...{descriptor,config,onChange,onBusy,errors,spec}}/>)}</>;
}
type SettingsProps={descriptor:ToolDescriptor;config:ConfigData;onChange:(patch:ConfigData)=>void;onBusy:(busy:boolean)=>void;errors:FieldError[];spec:NonNullable<ToolDescriptor['settings']>[number]};
function SettingsMapping({descriptor,config,onChange,onBusy,errors,spec}:SettingsProps) {
    const [catalog,setCatalog]=useState<SettingsCatalogue|null>(null),[error,setError]=useState('');
    const latest=useRef({config,onChange});latest.current={config,onChange};
    const scientific=JSON.stringify(Object.fromEntries(Object.entries(config).filter(([key])=>!key.startsWith('__gui_'))));
    useEffect(()=>{
        const controller=new AbortController();
        const timer=setTimeout(()=>void postJson<SettingsCatalogue>(`/api/v1/gui/tools/${descriptor.tool_id}/settings/${spec.config_field}`,{config:JSON.parse(scientific)},controller.signal).then(data=>{
            if(controller.signal.aborted)return;setCatalog(data);setError('');
            const versions=latest.current.config.__gui_settings_versions as Record<string,string>||{};
            if(versions[spec.config_field]!==data.engine_version)latest.current.onChange({__gui_settings_versions:{...versions,[spec.config_field]:data.engine_version}});
        }).catch(e=>{if(!controller.signal.aborted)setError(e.message)}),200);
        return()=>{controller.abort();clearTimeout(timer)};
    },[scientific,descriptor.tool_id,spec.config_field]);
    return <SettingsControls {...{descriptor,config,onChange,onBusy,errors,spec,catalog,error}}/>;
}

/** Pure metadata-driven controls also support reference and preview catalogues. */
export function SettingsControls({descriptor,config,onChange,onBusy,errors,spec,catalog,error=''}:SettingsProps&{catalog:SettingsCatalogue|null;error?:string}) {
    const [search,setSearch]=useState(''),[changedOnly,setChangedOnly]=useState(false),[advancedOpen,setAdvancedOpen]=useState(false);
    const overrides=(config[spec.config_field]||{}) as ConfigData;
    const effective=(field:Setting)=>has(overrides,field.path)?overrides[field.path]:spec.managed_fields.includes(field.path)&&has(config,field.path)&&config[field.path]!==null?config[field.path]:field.value;
    const patchValues=(patch:ConfigData)=>onChange({[spec.config_field]:{...overrides,...patch}});
    const set=(field:Setting,value:unknown)=>{
        const top=spec.managed_fields.find(key=>key===field.path);
        if(top&&!has(overrides,field.path))onChange({[top]:value});else patchValues({[field.path]:value});
    };
    const reset=(fields:Setting[])=>{
        const next={...overrides},patch:ConfigData={};
        for(const field of fields){if(field.group==='Custom settings')delete next[field.path];else next[field.path]=field.default;if(spec.managed_fields.includes(field.path))patch[field.path]=field.default;}
        onChange({...patch,[spec.config_field]:next});
    };
    const fieldView=(field:Setting)=>{
        const value=effective(field),edited=!same(value,field.default),q=quantity(value);
        const rawUnit=value!==null&&typeof value==='object'&&'unit' in value?value.unit:undefined;
        const unit=q?.[2]||(typeof rawUnit==='string'?rawUnit:field.unit)||'';
        return <div key={field.path} className="field">{edited&&<div className="between"><span className="small muted">Changed</span><Button kind="sm quiet" onClick={()=>reset([field])}>Reset</Button></div>}
            {field.unit&&JSON.stringify(field.schema).includes('\"array\"')?<><SchemaField name={field.path} schema={{...field.schema,title:field.label,description:field.description}} root={field.schema} value={value&&typeof value==='object'?(value as {val:unknown}).val:value} onChange={v=>set(field,v===null?null:{val:v,unit})} onBusy={onBusy} errors={errors}/><small>Unit: {prettyUnit(unit)}</small></>:field.unit?<><label>{field.label} ({prettyUnit(unit)})</label><div className="flex"><input aria-label={field.label} type="number" step="any" value={q?.[1]??(typeof value==='number'?value:'')} disabled={value===null} onChange={e=>set(field,e.target.value===''?'':`${e.target.value} ${unit}`)}/><select aria-label={`${field.label} unit`} value={unit} disabled={value===null} onChange={e=>{
                const factors:Record<string,number>={femtosecond:1e-6,picosecond:1e-3,nanosecond:1};
                const number=q?Number(q[1]):0;
                set(field,`${factors[unit]&&factors[e.target.value]?number*factors[unit]/factors[e.target.value]:number} ${e.target.value}`);
            }}>{(unit in {nanosecond:1,picosecond:1,femtosecond:1}?['femtosecond','picosecond','nanosecond']:[unit]).map(u=><option key={u} value={u}>{prettyUnit(u)}</option>)}</select></div>{JSON.stringify(field.schema).includes('"null"')&&<label className="check-field"><input type="checkbox" checked={value===null} onChange={e=>set(field,e.target.checked?null:field.default??`0 ${unit}`)}/>Disabled / null</label>}</>:<SchemaField name={field.path} schema={{...field.schema,title:field.label,description:field.description}} root={field.schema} value={value} onChange={v=>set(field,v)} onBusy={onBusy} errors={errors}/>}
            <details className="setting-info"><summary>Details and default</summary><code>{field.path}</code><small>Default: {typeof field.default==='object'?JSON.stringify(field.default):String(field.default)}{field.description&&` · ${field.description}`}</small></details></div>;
    };
    const fields=catalog?.fields||[];
    const changed=(field:Setting)=>!same(effective(field),field.default);
    const primary=fields.filter(field=>field.common);
    const advanced=fields.filter(field=>!field.common);
    const changedCount=advanced.filter(changed).length;
    const matches=(field:Setting)=>(!changedOnly||changed(field))&&`${field.label} ${field.path} ${field.group}`.toLowerCase().includes(search.toLowerCase());
    const visible=advanced.filter(matches);
    const schedulePaths=new Set(catalog?.schedules?.flatMap(schedule=>[...schedule.fields,schedule.count_field])||[]);
    const groups=[...new Set(visible.filter(field=>!schedulePaths.has(field.path)).map(field=>field.group))];
    const schedules=catalog?.schedules?.filter(schedule=>[...schedule.fields,schedule.count_field].some(path=>visible.some(field=>field.path===path)));
    return <section className="section-break">
        <h3>{spec.title}</h3>
        {error&&<Notice tone="error">{error}</Notice>}{catalog?.warnings.map((warning,index)=><Notice key={index}>{warning}</Notice>)}
        {!catalog&&<p className="muted small">Loading protocol settings…</p>}
        <div className="fields" aria-label="Key simulation settings">{primary.map(fieldView)}</div>
        {!!changedCount&&<p className="small muted">{changedCount} advanced {changedCount===1?'setting differs':'settings differ'} from defaults. <button type="button" className="text-link" onClick={()=>{setAdvancedOpen(true);setChangedOnly(true);setSearch('')}}>Review changes</button></p>}
        <details className="advanced" open={advancedOpen} onToggle={event=>setAdvancedOpen(event.currentTarget.open)}>
            <summary>Advanced simulation settings{changedCount>0&&` · ${changedCount} changed`}</summary>
            <div className="panel-body">
                <p className="muted small">{catalog?`${catalog.engine_name||'Protocol'} ${catalog.engine_version} · ${catalog.source==='installed'?'Installed settings':'Reference catalogue; worker verification required'}`:'Loading protocol settings…'}</p>
                <div className="toolbar"><input type="search" aria-label="Search protocol settings" placeholder="Find an advanced setting…" value={search} onChange={event=>setSearch(event.target.value)}/><label className="check-field"><input type="checkbox" checked={changedOnly} onChange={event=>setChangedOnly(event.target.checked)}/>Only changed settings</label></div>
                {groups.map(group=>{
                    const items=visible.filter(field=>field.group===group&&!schedulePaths.has(field.path));
                    const groupFields=advanced.filter(field=>field.group===group&&!schedulePaths.has(field.path));
                    const count=groupFields.filter(changed).length;
                    return <details key={group} className="advanced" open={Boolean(search||changedOnly)}>
                        <summary>{group}{count>0&&` · ${count} changed`}</summary>
                        <div className="panel-body"><Button kind="sm quiet" onClick={()=>reset(groupFields)}>Reset group</Button><div className="fields">{items.map(fieldView)}</div></div>
                    </details>;
                })}
                {schedules?.map(schedule=><LambdaSchedule key={schedule.title} title={schedule.title} onReset={()=>reset(fields.filter(field=>[...schedule.fields,schedule.count_field].includes(field.path)))} fields={schedule.fields.map(path=>fields.find(field=>field.path===path)!)} values={schedule.fields.map(path=>overrides[path]??fields.find(field=>field.path===path)?.value) as unknown[][]} onChange={rows=>patchValues({...Object.fromEntries(schedule.fields.map((path,index)=>[path,rows.map(row=>row[index])])),[schedule.count_field]:rows.length})} initiallyOpen={Boolean(search||changedOnly)}/>)}
                {!visible.length&&<p className="muted small">No matching advanced settings. Key settings remain visible above.</p>}
                <details className="advanced"><summary>Custom overrides / JSON</summary><p className="muted small">Existing custom entries are preserved. Normal settings are editable above.</p><SchemaField name={spec.config_field} schema={descriptor.schema.properties?.[spec.config_field]||{type:'object'}} root={descriptor.schema} value={overrides} onChange={value=>onChange({[spec.config_field]:value})} onBusy={onBusy} errors={errors}/></details>
                <Button kind="sm quiet" disabled={!catalog} onClick={()=>reset(fields)}>Reset protocol defaults</Button>
            </div>
        </details>
    </section>;

}

export function parseLambdaTable(text:string,width:number):number[][]|null {
    const rows=text.replace(/\r?\n$/,'').split(/\r?\n/).map(line=>{
        const cells=line.includes(',')||line.includes(';')||line.includes('\t') ?
            line.split(/[,;\t]/) : line.trim().split(/\s+/);
        return cells.map(cell=>cell.trim() ? Number(cell) : Number.NaN);
    });
    return width>0 && rows.every(row=>row.length===width && row.every(value=>Number.isFinite(value)&&value>=0&&value<=1)) ? rows : null;
}

export function LambdaSchedule({title,fields,values,onChange,onReset,initiallyOpen=false}:{title:string;fields:Setting[];values:unknown[][];onChange:(rows:unknown[][])=>void;onReset?:()=>void;initiallyOpen?:boolean}) {
    const [page,setPage]=useState(0),[paste,setPaste]=useState(''),[error,setError]=useState('');
    const rows=Array.from({length:Math.max(0,...values.map(v=>v?.length||0))},(_,i)=>values.map(v=>v?.[i]??''));
    useEffect(()=>setPage(p=>Math.min(p,Math.max(0,Math.ceil(rows.length/25)-1))),[rows.length]);
    const colors=fields.map((_,index)=>`hsl(${(177+index*137.5)%360} 60% 48%)`);
    return <details className="advanced" open={initiallyOpen}><summary>{title} · {rows.length} lambda windows / replicas</summary><p className="muted small">Edit all {fields.length} components together. Adding or removing a row also changes the replica count. No schedule is interpolated automatically.</p>{onReset&&<Button kind="sm quiet" onClick={onReset}>Reset schedule and replica count</Button>}
        <svg viewBox="0 0 600 150" role="img" aria-label={`${title} lambda schedule`} style={{width:'100%',maxHeight:180}}>{values.map((values,index)=><polyline key={index} fill="none" stroke={colors[index]} strokeWidth="2" points={values.map((value,i)=>typeof value==='number'?`${20+i/Math.max(1,rows.length-1)*560},${130-value*110}`:'').join(' ')}/>)}</svg>
        <div className="table-scroll"><table className="data-table"><thead><tr><th>Window</th>{fields.map((field,index)=><th key={field.path} style={{color:"var(--ink)",fontSize:"0.8rem",borderBottom:"3px solid "+colors[index]}}>{field.label}</th>)}<th/></tr></thead><tbody>{rows.slice(page*25,page*25+25).map((row,index)=><tr key={page*25+index}><td>{page*25+index+1}</td>{row.map((value,column)=><td key={column}><input type="number" min="0" max="1" step="any" aria-label={`${fields[column].label} window ${page*25+index+1}`} value={String(value)} onChange={e=>{const next=rows.map(r=>[...r]);next[page*25+index][column]=e.target.value===''?'':Number(e.target.value);onChange(next)}}/></td>)}<td><Button kind="sm" onClick={()=>onChange(rows.filter((_,i)=>i!==page*25+index))}>Remove</Button></td></tr>)}</tbody></table></div>
        <div className="flex"><Button kind="sm" disabled={!page} onClick={()=>setPage(p=>p-1)}>Previous windows</Button><Button kind="sm" disabled={(page+1)*25>=rows.length} onClick={()=>setPage(p=>p+1)}>More windows</Button><Button kind="sm" onClick={()=>{onChange([...rows,fields.map(()=>'')]);setPage(Math.floor(rows.length/25))}}>Add window</Button></div>
        <details><summary>Paste table ({fields.map(field=>field.label).join(', ')})</summary><textarea aria-label={`Paste ${title} lambda table`} value={paste} onChange={e=>setPaste(e.target.value)} placeholder={fields.map(()=>0).join(', ')}/><Button kind="sm" onClick={()=>{const next=parseLambdaTable(paste,fields.length);if(!next){setError(`Provide ${fields.length} numeric columns between 0 and 1 for every row.`);return;}setError('');onChange(next);setPage(0)}}>Apply table and replica count</Button>{error&&<Notice tone="error">{error}</Notice>}</details>
    </details>;
}
