import React, {useEffect, useState} from 'react';
import {postJson} from '../lib/api';
import {computeProfiles} from '../lib/computeProfiles';
import {SchemaField} from './SchemaForm';
import {Notice} from './WorkbenchUI';
import type {ConfigData, FieldError, PreparationState, ToolDescriptor} from '../lib/types';

type Option={id:string;reasons:string[];input_present:boolean;suggested:ConfigData};
export function PreparationSetup({descriptor,config,onChange,onBusy,errors,compute=false,review=false}:{
    descriptor:ToolDescriptor;config:ConfigData;onChange:(patch:ConfigData)=>void;onBusy:(busy:boolean)=>void;errors:FieldError[];compute?:boolean;review?:boolean;
}) {
    const state=(config.__gui_preparations||{}) as PreparationState;
    const [options,setOptions]=useState<Option[]>([]),[error,setError]=useState('');
    const scientific=JSON.stringify(Object.fromEntries(Object.entries(config).filter(([k])=>!k.startsWith('__gui_'))));
    useEffect(()=>{
        if(!descriptor.preparations?.length)return;
        const controller=new AbortController();
        const timer=setTimeout(()=>void postJson<{items:Option[]}>(`/api/v1/gui/tools/${descriptor.tool_id}/preparation-options`,{config:JSON.parse(scientific)},controller.signal)
            .then(data=>{if(!controller.signal.aborted){setOptions(data.items);setError('');}})
            .catch(e=>{if(!controller.signal.aborted)setError(e.message)}),200);
        return()=>{clearTimeout(timer);controller.abort();};
    },[descriptor.tool_id,scientific]);
    if(!descriptor.preparations?.length)return null;
    const unknown=Object.keys(state).filter(id=>state[id].enabled&&!descriptor.preparations?.some(spec=>spec.id===id));
    return <>{unknown.map(id=><Notice tone="error" key={id}>Preparation {id} is no longer available. <button type="button" onClick={()=>onChange({__gui_preparations:{...state,[id]:{...state[id],enabled:false}}})}>Remove preparation</button></Notice>)}{error&&<Notice tone="warning">Preparation options: {error}</Notice>}{descriptor.preparations.map(spec=>{
        const current=state[spec.id],option=options.find(o=>o.id===spec.id),provider=spec.provider;
        if(!config[spec.target_field]&&!current?.enabled)return null;
        if((compute||review)&&!current?.enabled)return null;
        const reasons=option?.reasons||[];
        const update=(patch:Partial<PreparationState[string]>)=>onChange({__gui_preparations:{...state,[spec.id]:{...(current||{enabled:false,config:{}}),...patch}}});
        const value={...(provider?.defaults||{}),...(option?.suggested||{}),...(current?.config||{})};
        const renderFields=(keys:string[],values:ConfigData,change:(key:string,v:unknown)=>void)=><div className="fields">{keys.map(key=><SchemaField key={key} name={key} schema={provider!.schema.properties?.[key]||{}} root={provider!.schema} required={provider!.schema.required?.includes(key)} value={values[key]} ports={provider!.inputs} onBusy={onBusy} errors={errors.filter(e=>e.loc[0]==='preparations'&&e.loc[1]===spec.id).map(e=>({...e,loc:e.loc.slice(2)}))} onChange={v=>change(key,v)}/>)}</div>;
        return <section className="field full panel" key={spec.id}><div className="panel-body">
            <h3>{review?'Preparation review':compute?'Preparation compute':spec.title}</h3>
            {!compute&&!review&&<label className="check-field"><input type="checkbox" checked={Boolean(current?.enabled)} disabled={(!spec.available||reasons.length>0)&&!current?.enabled||!option} onChange={e=>update({enabled:e.target.checked,config:value})}/>Prepare with {provider?.title||spec.tool_id} before {descriptor.title}</label>}
            {!spec.available&&<p className="muted small">{spec.reason}</p>}{reasons.map((r,i)=><Notice tone={current?.enabled?'error':'warning'} key={i}>{r}</Notice>)}
            {current?.enabled&&provider&&<>
                <p className="small muted">Protonation: {String(value.protonation_policy||'preserve')} · Termini: {String(value.termini_policy||'charged')} · Force fields: {Array.isArray(value.forcefields)&&value.forcefields.length?value.forcefields.join(', '):'selection required'}</p>
                {!compute&&!review&&<details className="advanced"><summary>Configure preparation…</summary><p className="muted small">Protein protonation and terminal treatment are independent. Ligands and cofactors are left untouched.</p>
                    {renderFields(Object.keys(provider.schema.properties||{}).filter(k=>!provider.compute_fields.includes(k)&&!provider.managed_fields.includes(k)&&k!=='job_name'&&k!==spec.provider_input_field),value,(k,v)=>update({config:{...value,[k]:v}}))}
                </details>}
                {compute&&<><label className="check-field"><input type="checkbox" checked={!current.compute} onChange={e=>update({compute:e.target.checked?null:Object.fromEntries(provider.compute_fields.filter(k=>k!=='export_results').map(k=>[k,config[k]]))})}/>Use the same compute settings as the calculation</label>
                    {current.compute&&<><label className="field">Apply a compute profile<select defaultValue="" onChange={e=>{const chosen=computeProfiles().find(p=>p.name===e.target.value);if(chosen)update({compute:{...current.compute,...chosen.config}});e.target.value='';}}><option value="">Choose a profile…</option>{computeProfiles().map(p=><option key={p.name} value={p.name}>{p.name==='gpu'?'GPU · short':p.name==='cpu'?'CPU · standard':p.name}</option>)}</select></label>
                        {renderFields(provider.compute_fields.filter(k=>k!=='export_results'),{...config,...current.compute},(k,v)=>update({compute:{...current.compute,[k]:v}}))}</>}
                    <p className="muted small">Preparation inherits the full profile, including GPU requests, until explicitly overridden.</p></>}
                {review&&<><p>Fix Structure → {descriptor.title}. The calculation starts after successful repair and verified publication.</p><p className="muted small">Preparation backend: {String(current.compute?.backend||config.backend)} · {current.compute?'Separate compute settings':'Same compute settings as calculation'}</p><details className="advanced"><summary>Effective preparation settings</summary><pre className="code">{JSON.stringify({...value,...Object.fromEntries(provider.compute_fields.map(k=>[k,config[k]])),...current.compute},null,2)}</pre></details></>}
            </>}
        </div></section>;
    })}</>;
}
