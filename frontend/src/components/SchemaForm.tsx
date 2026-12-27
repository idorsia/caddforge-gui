import React, { useEffect, useId, useState } from 'react';
import { apiGet, apiPost } from '../lib/api';
import { useResource } from '../lib/hooks';
import { concrete, fieldLabel, resolveSchema, schemaDefault, variants } from '../lib/schema';
import type { ConfigData, FieldError, Port, PreviousJobInput, Schema } from '../lib/types';
import { Icon } from './Icon';
import { Button, Notice } from './WorkbenchUI';
type Props = {
    name: string;
    schema: Schema;
    root: Schema;
    value: unknown;
    onChange: (value: unknown, linked?: ConfigData) => void;
    fromJob?: boolean;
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
type JobArtifact = { id: string; label: string; path: string };

function ArtifactInput({kind, provider, value, busy, onSelect}: {
    kind: string;
    provider?: PreviousJobInput;
    value: unknown;
    busy: boolean;
    onSelect: (item: JobArtifact) => void;
}) {
    const [search, setSearch] = useState('');
    const [{query, offset}, setPage] = useState({query: '', offset: 0});
    useEffect(() => {
        const timer = setTimeout(() => setPage({query: search, offset: 0}), 250);
        return () => clearTimeout(timer);
    }, [search]);
    const pageSize = 100;
    const params = new URLSearchParams({search: query});
    if (provider) {
        params.set('offset', String(offset));
        params.set('limit', String(pageSize));
    } else params.set('kind', kind);
    const {data, error, loading} = useResource<{items: JobArtifact[]; truncated?: boolean}>(
        (provider?.endpoint ?? '/api/v1/gui/artifacts') + '?' + params
    );
    const pending = busy || loading || query !== search;
    const selected = provider && data?.items.find(a => a.path === value);
    return <>
        <input type="search" aria-label={provider ? 'Find a ' + provider.label.toLowerCase() : 'Find a compatible job artifact'}
            placeholder={provider?.search_hint ?? 'Filter by job name or artifact filename…'}
            disabled={busy} value={search} onChange={e => setSearch(e.target.value)}/>
        <select aria-label={provider?.label ?? 'Select an artifact from a completed job'}
            value={selected?.id ?? ''} disabled={pending || !!error} onChange={e => {
                const artifact = data?.items.find(a => a.id === e.target.value);
                if (artifact) onSelect(artifact);
            }}>
            <option value="" disabled={!!provider}>{loading ? 'Loading…' : provider
                ? 'Choose a ' + provider.label.toLowerCase() : 'Choose a completed job output'}</option>
            {data?.items.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
        </select>
        {provider && (!!offset || data?.truncated) && <div className="flex">
            <Button kind="sm quiet" disabled={pending || !offset}
                onClick={() => setPage({query, offset: offset - pageSize})}>Previous</Button>
            <Button kind="sm quiet" disabled={pending || !data?.truncated}
                onClick={() => setPage({query, offset: offset + pageSize})}>Next</Button>
        </div>}
        {!provider && data?.truncated && <small>Showing the first 200 matches. Refine the filter to find a specific artifact.</small>}
        {error && <small role="alert" className="field-error">{error}</small>}
        {!pending && !error && !data?.items.length && <small role="status">{provider
            ? query ? 'No matching entries.' : 'No compatible downloads found.'
            : 'No compatible published outputs were found in recent completed jobs.'}</small>}
    </>;
}
export function PathInput({ value, onChange, label, kind = 'file', multiple = false, onBusy, port, fromJob }: {
    value: unknown;
    onChange: Props['onChange'];
    port?: Port;
    fromJob?: boolean;
    label: string;
    kind?: string;
    multiple?: boolean;
    onBusy?: (busy: boolean) => void;
}) {
    const provider = port?.previous_job;
    const [mode, setMode] = useState(provider && fromJob && value ? 'artifact' : 'path');
    const [busy, setBusy] = useState(false);
    const [dragging, setDragging] = useState(false);
    const [error, setError] = useState('');
    const paths = Array.isArray(value) ? value.map(String) : value ? [String(value)] : [];
    const canonicalPaths = paths.join('\n');
    const [serverPaths, setServerPaths] = useState(canonicalPaths);
    const controller = React.useRef<AbortController | null>(null);
    const fileInput = React.useRef<HTMLInputElement>(null);
    useEffect(() => () => controller.current?.abort(), []);
    useEffect(() => {
        setServerPaths(text => splitPaths(text).join('\n') === canonicalPaths ? text : canonicalPaths);
    }, [canonicalPaths]);

    const updatePaths = (added: string[]) => {
        onChange(multiple ? [...new Set([...paths, ...added])] : added[0]);
    };
    const selectArtifact = async (item: JobArtifact) => {
        if (!provider || !port) return updatePaths([item.path]);
        if (controller.current) return;
        const operation = new AbortController();
        controller.current = operation;
        setBusy(true);
        onBusy?.(true);
        setError('');
        try {
            const {config} = await apiGet<{config: ConfigData}>(
                provider.endpoint + '/' + encodeURIComponent(item.id), {signal: operation.signal}
            );
            if (config[port.config_field] !== item.path) throw new Error('The selected output has changed. Refresh and try again.');
            if (!operation.signal.aborted) onChange(item.path, config);
        } catch (e) {
            if (!operation.signal.aborted) setError((e as Error).message);
        } finally {
            controller.current = null;
            if (!operation.signal.aborted) setBusy(false);
            onBusy?.(false);
        }
    };
    const upload = async (files: FileList) => {
        if (!files.length || controller.current) return;
        if (!multiple && files.length > 1) {
            setError('Choose one file for this input.');
            return;
        }
        const operation = new AbortController();
        controller.current = operation;
        setBusy(true);
        onBusy?.(true);
        setError('');
        try {
            const uploaded: string[] = [];
            for (const file of Array.from(files)) {
                const form = new FormData();
                form.append('file', file);
                const result = await apiPost<{path: string}>('/api/v1/gui/uploads', {
                    body: form, signal: operation.signal,
                });
                uploaded.push(result.path);
            }
            if (!operation.signal.aborted) updatePaths(uploaded);
        } catch (e) {
            if (!operation.signal.aborted) setError((e as Error).message);
        } finally {
            controller.current = null;
            if (!operation.signal.aborted) setBusy(false);
            onBusy?.(false);
        }
    };

    return <div className="path-input">
        <div className="input-tabs" role="group" aria-label={`${label} source`}>
            {[['path', 'Server path'], ['upload', 'Upload'], ['artifact', 'Previous job']].map(([id, title]) =>
                id === 'artifact' && provider === false ? null :
                <button type="button" key={id} className={mode === id ? 'active' : ''}
                    aria-pressed={mode === id} disabled={busy} onClick={() => {setMode(id); setError('');}}>
                    {title}
                </button>)}
        </div>
        {mode === 'path' && (multiple
            ? <textarea aria-label={`${label} server paths`} rows={2} value={serverPaths}
                onChange={event => {
                    setServerPaths(event.target.value);
                    onChange(splitPaths(event.target.value));
                }} placeholder="One server path per line"/>
            : <input aria-label={`${label} server path`} value={String(value ?? '')}
                onChange={event => onChange(event.target.value || undefined)} placeholder="/path/on/server/…"/>)}
        {mode === 'artifact' && <ArtifactInput kind={kind} provider={provider || undefined}
            busy={busy} value={fromJob ? value : undefined} onSelect={item => void selectArtifact(item)}/>}
        {mode === 'artifact' && busy && <small role="status">Verifying selected output…</small>}
        {mode === 'upload' && <div className={`upload-box ${dragging ? 'dragging' : ''}`}
            onDragOver={event => {event.preventDefault(); if (!busy) setDragging(true);}}
            onDragLeave={event => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
            }}
            onDrop={event => {
                event.preventDefault();
                setDragging(false);
                void upload(event.dataTransfer.files);
            }}>
            <span className="upload-icon"><Icon name="upload"/></span>
            <div className="upload-copy">
                <strong role="status">{busy ? 'Uploading…' : multiple ? 'Drop files here' : 'Drop a file here'}</strong>
            </div>
            <Button kind="sm" disabled={busy} aria-label={`${multiple ? 'Browse for files' : 'Browse for a file'} for ${label}`}
                onClick={() => fileInput.current?.click()}>
                {paths.length ? multiple ? 'Add files' : 'Replace file' : multiple ? 'Browse files' : 'Browse'}
            </Button>
            <input hidden ref={fileInput} type="file" aria-label={`Upload ${label}`} multiple={multiple}
                disabled={busy} onChange={event => {
                    if (event.target.files) void upload(event.target.files);
                    event.target.value = '';
                }}/>
        </div>}
        {!!paths.length && mode !== 'path' && <ul className="selected-files" aria-label={`Selected files for ${label}`}>
            {paths.map((path, index) => <li className="selected-file" key={`${index}-${path}`}>
                <span className="file-icon"><Icon name="file"/></span>
                <div><strong>{pathBasename(path)}</strong><small className="artifact-path">{path}</small></div>
                <Button kind="sm quiet" icon="close" disabled={busy} aria-label={`Remove ${pathBasename(path)}`}
                    onClick={() => onChange(multiple ? paths.filter((_, item) => item !== index) : undefined)}/>
            </li>)}
        </ul>}
        {error && <Notice tone="error">{error}</Notice>}
    </div>;
}

function splitPaths(input: string): string[] {
    return input.split('\n').map(path => path.trim()).filter(Boolean);
}

export function pathBasename(path: string): string {
    return path.split(/[\\/]/).pop() || path;
}

export function AdvancedFields({label, hasError, children}: {
    label: string;
    hasError: boolean;
    children: React.ReactNode;
}) {
    return <details key={String(hasError)} open={hasError || undefined} className="advanced field full"><summary>{label}</summary><div className="fields">{children}</div></details>;
}

function FieldHelp({label, text}: {label: string; text: string}) {
    const id = useId();
    const [open, setOpen] = useState(false);
    return <div className="schema-field-help">
        <button type="button" aria-label={'About ' + label} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>ⓘ</button>
        <small id={id} hidden={!open}>{text}</small>
    </div>;
}

export function SchemaField({ name, schema, root, value, onChange, required = false, path = [name], errors = [], port: declaredPort, ports = [], onBusy, fromJob }: Props) {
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
    const resource = resolved['x-caddforge-resource'];
    if (resource && typeof resource.host_source === 'string' && resource.host_source.trim()) {
        const installed = resolved.default ?? null;
        const overridden = value !== undefined && JSON.stringify(value) !== JSON.stringify(installed);
        return <div className="field full installed-resource">
            <strong>{label}</strong>
            <div>Provided by {resource.host_source}</div>
            {overridden && <Notice tone="warning">
                This imported override cannot be used here.
                <Button kind="sm" onClick={() => onChange(installed)}>Reset {label}</Button>
            </Notice>}
            {fieldErrors.map((error, index) => <div role="alert" key={index}>{error.msg}</div>)}
        </div>;
    }
    const checkbox = selected.type === 'boolean' && s['x-widget'] === 'checkbox' && !nullable;
    const renderInput = () => {
        if (selected.enum) {
            const labels = resolved['x-enum-labels'] || selected['x-enum-labels'] || {};
            return <select id={id} value={value === null ? '__null' : value === undefined ? '__default' : JSON.stringify(value)} onChange={e => onChange(e.target.value === '__default' ? undefined : e.target.value === '__null' ? null : JSON.parse(e.target.value))}>
                <option value="__default">{labels.__default || (required && !nullable ? 'Choose a value' : 'Use default / unset')}</option>
                {nullable && <option value="__null">{labels.__null || 'Not set (null)'}</option>}
                {selected.enum.map((v, i) => <option key={i} value={JSON.stringify(v)}>{labels[String(v)] || String(v)}</option>)}
            </select>;
        }
        if (checkbox)
            return <label className="schema-checkbox" htmlFor={id}><input id={id} type="checkbox" checked={Boolean(value ?? s.default)} aria-describedby={s.description ? id + '-help' : undefined} onChange={e => onChange(e.target.checked)}/>{label}</label>;
        if (selected.type === 'boolean')
            return <select id={id} value={value === true ? 'true' : value === false ? 'false' : value === null ? 'null' : 'unset'} onChange={e => onChange(e.target.value === 'unset' ? undefined : e.target.value === 'null' ? null : e.target.value === 'true')}>{(!required || nullable) && <option value="unset">Use default / unset</option>}{nullable&&<option value="null">Not set (null)</option>}<option value="true">Enabled</option><option value="false">Disabled</option></select>;
        if (selected.type === 'object' && selected.properties) {
            const entries = Object.entries(selected.properties);
            const advanced = entries.filter(([, child]) => resolveSchema(child, root)['x-advanced']);
            const renderChild = ([key, child]: [string, Schema]) => <SchemaField key={key} name={key} schema={child} root={root} required={selected.required?.includes(key)} path={[...path, key]} errors={errors} ports={ports} value={(value as Record<string, unknown> | null)?.[key]} onChange={v => { const updated = { ...(value as object || {}) } as Record<string, unknown>; if (v === undefined)
                delete updated[key];
            else
                updated[key] = v; onChange(updated); }} onBusy={onBusy}/>;
            return <div className="nested-fields fields">{entries.filter(entry => !advanced.includes(entry)).map(renderChild)}
                {advanced.length > 0 && <AdvancedFields label={'Advanced ' + label.toLowerCase() + ' settings'} hasError={advanced.some(([key]) => errors.some(error => [...path, key].every((part, index) => error.loc[index] === part)))}>{advanced.map(renderChild)}</AdvancedFields>}
            </div>;
        }
        if (selected.type === 'array') {
            const items = Array.isArray(value) ? value : [], item = selected.items || selected.prefixItems?.[0] || {};
            const itemSchema = concrete(item, root);
            if (port && itemSchema.format === 'path')
                return <PathInput value={items} label={label} onChange={onChange} kind={port.kind} multiple onBusy={onBusy}/>;
            return <div className="array-field">{items.map((entry, index) => <div className="array-item" key={index}><SchemaField name={`${name} ${index + 1}`} schema={selected.prefixItems?.[index] || item} root={root} value={entry} path={[...path, index]} errors={errors} ports={ports} onChange={v => onChange(items.map((old, i) => i === index ? v : old))} onBusy={onBusy}/><Button icon="trash" kind="sm quiet" aria-label={`Remove ${label} item ${index + 1}`} onClick={() => onChange(items.filter((_, i) => i !== index))}/></div>)}<Button icon="plus" kind="sm" disabled={Boolean(selected.prefixItems && items.length >= selected.prefixItems.length)} onClick={() => onChange([...items, schemaDefault(selected.prefixItems?.[items.length] || item, root)])}>Add item</Button></div>;
        }
        if (port && selected.format === 'path')
            return <PathInput value={value} onChange={onChange} kind={port.kind} label={label}
                port={port} fromJob={fromJob} onBusy={onBusy}/>;
        if (selected.type === 'integer' || selected.type === 'number')
            return <input id={id} type="number" step={selected.type === 'integer' ? '1' : 'any'} min={selected.minimum ?? selected.exclusiveMinimum} max={selected.maximum ?? selected.exclusiveMaximum} value={value === null || value === undefined ? '' : String(value)} placeholder={selected.default === undefined ? 'Optional' : String(selected.default)} onChange={e => onChange(e.target.value === '' ? undefined : Number(e.target.value))}/>;
        if (selected.type === 'string' || selected.format === 'path')
            return <input id={id} type="text" value={String(value ?? '')} onChange={e => onChange(e.target.value === '' && !required ? undefined : e.target.value)}/>;
        return <JsonEditor label={label} value={value} onChange={onChange} onBusy={onBusy}/>;
    };
    const complex = selected.type === 'object' || selected.type === 'array';
    return <div className={`field ${complex || checkbox ? 'full' : ''}`}>{!checkbox && <label htmlFor={port || complex ? undefined : id}>{label}{required && <span className="required">*</span>}</label>}{s['x-help'] && <FieldHelp label={label} text={s['x-help']}/>}{choices.length > 1 && <select aria-label={`${label} variant`} value={Math.max(0, choice)} onChange={e => { const index = Number(e.target.value); setChoice(index); onChange(schemaDefault(choices[index], root)); }}>{choices.map((v, i) => <option key={i} value={i}>{v.title || v.type || `Variant ${i + 1}`}</option>)}</select>}{renderInput()}{nullable&&selected.type!=='boolean'&&!selected.enum&&<small><button className="text-link" type="button" onClick={()=>onChange(value===null?undefined:null)}>{value===null?'Explicitly unset (null) · Use default instead':'Set to null'}</button></small>}{s.description && <small id={`${id}-help`}>{s.description}</small>}{fieldErrors.map((e, i) => <small className="field-error" role="alert" key={i}>{e.msg}</small>)}</div>;
}
