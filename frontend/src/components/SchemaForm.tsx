import React, { useEffect, useId, useState } from 'react';
import { apiGet, apiPost } from '../lib/api';
import { useResource } from '../lib/hooks';
import { concrete, fieldLabel, resolveSchema, schemaDefault, variants } from '../lib/schema';
import type { FieldError, Port, Schema } from '../lib/types';
import { Icon } from './Icon';
import { Button, Notice } from './WorkbenchUI';
type Props = {
    name: string;
    schema: Schema;
    root: Schema;
    value: unknown;
    onChange: (value: unknown) => void;
    required?: boolean;
    path?: Array<string | number>;
    errors?: FieldError[];
    port?: Port;
    ports?: Port[];
    onBusy?: (busy: boolean) => void;
};
export function JsonEditor({ value, onChange, label, onBusy }: {
    value: unknown;
    onChange: (value: unknown) => void;
    label: string;
    onBusy?: (busy: boolean) => void;
}) {
    const invalid = React.useRef(false), busyCallback = React.useRef(onBusy);
    busyCallback.current = onBusy;
    useEffect(() => () => { if (invalid.current)
        busyCallback.current?.(false); }, []);
    const [text, setText] = useState(JSON.stringify(value ?? {}, null, 2)), [error, setError] = useState('');
    useEffect(() => { setText(JSON.stringify(value ?? {}, null, 2)); setError(''); if (invalid.current) {
        invalid.current = false;
        busyCallback.current?.(false);
    } }, [value]);
    return <><textarea className="json-editor" aria-label={label} value={text} rows={5} onChange={e => { const next = e.target.value; setText(next); try {
        onChange(JSON.parse(next));
        setError('');
        if (invalid.current) {
            invalid.current = false;
            busyCallback.current?.(false);
        }
    }
    catch {
        setError('Enter valid JSON before continuing.');
        if (!invalid.current) {
            invalid.current = true;
            busyCallback.current?.(true);
        }
    } }}/>{error && <small className="field-error" role="alert">{error}</small>}</>;
}
function ArtifactInput({kind,onChange}:{kind:string;onChange:(value:unknown)=>void}) {
    const [search,setSearch]=useState(''),[query,setQuery]=useState('');
    useEffect(()=>{const timer=setTimeout(()=>setQuery(search),250);return()=>clearTimeout(timer)},[search]);
    const {data,error,loading}=useResource<{items:Array<{id:string;label:string;path:string}>;truncated?:boolean}>(`/api/v1/gui/artifacts?kind=${encodeURIComponent(kind)}&search=${encodeURIComponent(query)}`);
    return <><input type="search" aria-label="Find a compatible job artifact" placeholder="Filter by job name or artifact filename…" value={search} onChange={e=>setSearch(e.target.value)}/><select aria-label="Select an artifact from a completed job" value="" onChange={e=>{const artifact=data?.items.find(a=>a.id===e.target.value);if(artifact)onChange(artifact.path)}}><option value="">{loading?'Loading compatible artifacts…':'Choose a completed job output'}</option>{data?.items.map(a=><option key={a.id} value={a.id}>{a.label}</option>)}</select>{data?.truncated&&<small>Showing the first 200 matches. Refine the filter to find a specific artifact.</small>}{error&&<small className="field-error">{error}</small>}{data&&!data.items.length&&<small>No compatible published outputs were found in recent completed jobs.</small>}</>;
}
export function PathInput({ value, onChange, label, kind = 'file', multiple = false, onBusy }: {
    value: unknown;
    onChange: (value: unknown) => void;
    label: string;
    kind?: string;
    multiple?: boolean;
    onBusy?: (busy: boolean) => void;
}) {
    const [mode, setMode] = useState('path'), [busy, setBusy] = useState(false), [error, setError] = useState('');
    const controller = React.useRef<AbortController | null>(null);
    useEffect(() => () => controller.current?.abort(), []);
    const upload = async (files: FileList | File[]) => { if (!files.length)
        return; controller.current?.abort(); controller.current = new AbortController(); setBusy(true); onBusy?.(true); setError(''); try {
        const paths = [];
        for (const file of Array.from(files)) {
            const form = new FormData();
            form.append('file', file);
            const result = await apiPost<{
                path: string;
            }>('/api/v1/gui/uploads', { body: form, signal: controller.current.signal });
            paths.push(result.path);
        }
        onChange(multiple ? paths : paths[0]);
    }
    catch (e) {
        if (!controller.current?.signal.aborted)
            setError((e as Error).message);
    }
    finally {
        setBusy(false);
        onBusy?.(false);
    } };
    return <div className="path-input"><div className="input-tabs" role="group" aria-label={`${label} source`}>{[['path', 'Server path'], ['upload', 'Upload'], ['artifact', 'Previous job']].map(([v, l]) => <button type="button" key={v} className={mode === v ? 'active' : ''} onClick={() => setMode(v)}>{l}</button>)}</div>{mode === 'path' ? multiple ? <textarea aria-label={`${label} server paths`} rows={3} value={Array.isArray(value) ? value.join('\n') : String(value ?? '')} onChange={e => onChange(e.target.value.split('\n').map(v => v.trim()).filter(Boolean))} placeholder="One server path per line"/> : <input aria-label={`${label} server path`} value={String(value ?? '')} onChange={e => onChange(e.target.value || undefined)} placeholder="/path/on/server/…"/> : mode === 'artifact' ? <ArtifactInput kind={kind} onChange={v => onChange(multiple ? [...new Set([...(Array.isArray(value)?value:[]),...(Array.isArray(v)?v:[v])])] : v)}/> : <label className="upload-box" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); void upload(e.dataTransfer.files); }}><Icon name="upload"/><strong>{busy ? 'Uploading and retaining your file…' : 'Drop a file or browse'}</strong><p>Files are staged on the GUI server.</p><input type="file" aria-label={`Upload ${label}`} multiple={multiple} disabled={busy} onChange={e => { if (e.target.files)
        void upload(e.target.files); }}/></label>}{value !== null && value !== undefined && String(value) && <div className="selected-file"><span className="file-icon"><Icon name="file"/></span><div style={{ minWidth: 0 }}><strong>{Array.isArray(value) ? `${value.length} selected paths` : String(value).split(/[\\/]/).pop()}</strong><small className="artifact-path">{Array.isArray(value) ? value.join('\n') : String(value)}</small></div></div>}{error && <Notice tone="error">{error}</Notice>}</div>;
}
export function SchemaField({ name, schema, root, value, onChange, required = false, path = [name], errors = [], port: declaredPort, ports = [], onBusy }: Props) {
    const selector = path.filter(p => typeof p === 'string').join('.');
    const port = declaredPort || ports.find(p => (p.runtime_selector || p.config_field).replace(/\[\]/g, '') === selector);
    const generated = useId(), id = `config-${generated.replace(/:/g, '')}`;
    const resolved = resolveSchema(schema, root), s = concrete(schema, root, value);
    const label = fieldLabel(name, s.title);
    const choices = variants(resolved, root);
    const fieldErrors = errors.filter(e => e.loc.map(String).join('.') === path.map(String).join('.'));
    const nullable = (resolved.anyOf || resolved.oneOf || []).some(v => resolveSchema(v, root).type === 'null');
    const [choice, setChoice] = useState(-1);
    const selected = choice >= 0 ? concrete(choices[choice], root, value) : s;
    const renderInput = () => {
        if (selected.enum) {
            const labels = resolved['x-enum-labels'] || selected['x-enum-labels'] || {};
            return <select id={id} value={value === null ? '__null' : value === undefined ? '__default' : JSON.stringify(value)} onChange={e => onChange(e.target.value === '__default' ? undefined : e.target.value === '__null' ? null : JSON.parse(e.target.value))}>
                <option value="__default">{labels.__default || (required && !nullable ? 'Choose a value' : 'Use default / unset')}</option>
                {nullable && <option value="__null">{labels.__null || 'Not set (null)'}</option>}
                {selected.enum.map((v, i) => <option key={i} value={JSON.stringify(v)}>{labels[String(v)] || String(v)}</option>)}
            </select>;
        }
        if (selected.type === 'boolean')
            return <select id={id} value={value === true ? 'true' : value === false ? 'false' : value === null ? 'null' : 'unset'} onChange={e => onChange(e.target.value === 'unset' ? undefined : e.target.value === 'null' ? null : e.target.value === 'true')}>{(!required || nullable) && <option value="unset">Use default / unset</option>}{nullable&&<option value="null">Not set (null)</option>}<option value="true">Enabled</option><option value="false">Disabled</option></select>;
        if (selected.type === 'object' && selected.properties)
            return <div className="nested-fields fields">{Object.entries(selected.properties).map(([key, child]) => <SchemaField key={key} name={key} schema={child} root={root} required={selected.required?.includes(key)} path={[...path, key]} errors={errors} ports={ports} value={(value as Record<string, unknown> | null)?.[key]} onChange={v => { const updated = { ...(value as object || {}) } as Record<string, unknown>; if (v === undefined)
                delete updated[key];
            else
                updated[key] = v; onChange(updated); }} onBusy={onBusy}/>)}</div>;
        if (selected.type === 'array') {
            const items = Array.isArray(value) ? value : [], item = selected.items || selected.prefixItems?.[0] || {};
            const itemSchema = concrete(item, root);
            if (port && itemSchema.format === 'path')
                return <PathInput value={items} label={label} onChange={onChange} kind={port.kind} multiple onBusy={onBusy}/>;
            return <div className="array-field">{items.map((entry, index) => <div className="array-item" key={index}><SchemaField name={`${name} ${index + 1}`} schema={selected.prefixItems?.[index] || item} root={root} value={entry} path={[...path, index]} errors={errors} ports={ports} onChange={v => onChange(items.map((old, i) => i === index ? v : old))} onBusy={onBusy}/><Button icon="trash" kind="sm quiet" aria-label={`Remove ${label} item ${index + 1}`} onClick={() => onChange(items.filter((_, i) => i !== index))}/></div>)}<Button icon="plus" kind="sm" disabled={Boolean(selected.prefixItems && items.length >= selected.prefixItems.length)} onClick={() => onChange([...items, schemaDefault(selected.prefixItems?.[items.length] || item, root)])}>Add item</Button></div>;
        }
        if (port && selected.format === 'path')
            return <PathInput value={value} onChange={onChange} kind={port.kind} label={label} onBusy={onBusy}/>;
        if (selected.type === 'integer' || selected.type === 'number')
            return <input id={id} type="number" step={selected.type === 'integer' ? '1' : 'any'} min={selected.minimum ?? selected.exclusiveMinimum} max={selected.maximum ?? selected.exclusiveMaximum} value={value === null || value === undefined ? '' : String(value)} placeholder={selected.default === undefined ? 'Optional' : String(selected.default)} onChange={e => onChange(e.target.value === '' ? undefined : Number(e.target.value))}/>;
        if (selected.type === 'string' || selected.format === 'path')
            return <input id={id} type="text" value={String(value ?? '')} onChange={e => onChange(e.target.value === '' && !required ? undefined : e.target.value)}/>;
        return <JsonEditor label={label} value={value} onChange={onChange} onBusy={onBusy}/>;
    };
    const complex = selected.type === 'object' || selected.type === 'array';
    return <div className={`field ${complex ? 'full' : ''}`}><label htmlFor={port || complex ? undefined : id}>{label}{required && <span className="required">*</span>}</label>{choices.length > 1 && <select aria-label={`${label} variant`} value={Math.max(0, choice)} onChange={e => { const index = Number(e.target.value); setChoice(index); onChange(schemaDefault(choices[index], root)); }}>{choices.map((v, i) => <option key={i} value={i}>{v.title || v.type || `Variant ${i + 1}`}</option>)}</select>}{renderInput()}{nullable&&selected.type!=='boolean'&&!selected.enum&&<small><button className="text-link" type="button" onClick={()=>onChange(value===null?undefined:null)}>{value===null?'Explicitly unset (null) · Use default instead':'Set to null'}</button></small>}{s.description && <small id={`${id}-help`}>{s.description}</small>}{fieldErrors.map((e, i) => <small className="field-error" role="alert" key={i}>{e.msg}</small>)}</div>;
}
