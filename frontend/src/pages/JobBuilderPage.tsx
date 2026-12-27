import { LigandMPNNEditor, updateLigandMPNNDraft } from '../components/LigandMPNN';
import {StructuredSettings} from '../components/StructuredSettings';
import { PreparationSetup } from '../components/PreparationSetup';
import { computeProfiles } from '../lib/computeProfiles';
import { createRoot } from 'react-dom/client';
import { useEditorViewers } from '../components/useEditorViewers';
import { InputAlternatives } from '../components/InputAlternatives';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiGet, ApiError, apiPost, postJson, withBase } from '../lib/api';
import { useResource } from '../lib/hooks';
import type { Backends, ConfigData, EditorSpec, FieldError, ToolDescriptor } from '../lib/types';
import { createIntentId } from '../lib/ids';
import { concrete, configYaml, fieldGroupVisible, fieldLabel, inputPatch } from '../lib/schema';
import { pathBasename, SchemaField } from '../components/SchemaForm';
import { Button, downloadFile, Empty, Notice, ToolMark, Modal } from '../components/WorkbenchUI';
import { Icon } from '../components/Icon';
const draftKey = (tool: string) => `caddforge:workbench:draft:${withBase('/')}:${tool}`;
export function saveDraft(tool: string, data: ConfigData, idempotencyKey = createIntentId(), draftId = createIntentId()) { localStorage.setItem(draftKey(tool), JSON.stringify({ contract_version: 2, tool_id: tool, config: data, idempotency_key: idempotencyKey, draft_id: draftId, updated_at: new Date().toISOString() })); }
export function clearDraft(tool: string, expectedIntent: string) {
    try {
        const stored = JSON.parse(localStorage.getItem(draftKey(tool)) || 'null');
        if (stored?.idempotency_key === expectedIntent)
            localStorage.removeItem(draftKey(tool));
    }
    catch { }
}
export function loadDraft(tool: string): ConfigData | null {
    try {
        const saved = JSON.parse(localStorage.getItem(draftKey(tool)) || 'null');
        return saved?.contract_version === 2 && saved.tool_id === tool ? saved.config : null;
    }
    catch {
        return null;
    }
}
type EditorContext = {
    draftId: string;
    config: ConfigData;
    onChange: (patch: ConfigData) => void;
    apiGet: typeof apiGet;
    apiPost: typeof apiPost;
    signal: AbortSignal;
    ui: unknown;
    errors: FieldError[];
    setBusy: (busy: boolean) => void;
    setDirty: (dirty: boolean, patch?: ConfigData) => void;
    goToInputs: () => void;
    toolId: string;
    createStructureViewer: ReturnType<typeof useEditorViewers>['createStructureViewer'];
    mountField: (host:HTMLElement, path:Array<string|number>, options?:{getValue?:()=>unknown; onChange?:(value:unknown)=>void;title?:string})=>{update:()=>void;dispose:()=>void};
};
function SetupEditor({ editor, config, onChange, errors, onBusy, draftId, descriptor, goToInputs }: {
    descriptor: ToolDescriptor;
    goToInputs: () => void;
    editor: EditorSpec;
    draftId: string;
    config: ConfigData;
    onChange: (patch: ConfigData) => void;
    errors: FieldError[];
    onBusy: (busy: boolean) => void;
}) {
    const host = useRef<HTMLDivElement>(null), instance = useRef<{
        update?: (context: EditorContext) => void;
        dispose?: () => void;
    }>();
    const [error, setError] = useState('');
    const { createStructureViewer, viewers } = useEditorViewers(host);
    const current = useRef({ config, onChange, errors, onBusy });
    const mountedFields = useRef(new Set<{update:()=>void;dispose:()=>void}>());
    current.current = { config, onChange, errors, onBusy };
    const context = useRef<EditorContext>();
    useEffect(() => {
        const controller = new AbortController();
        let disposed = false;
        setError('');
        void (async () => {
            try {
                const editorUrl = new URL(editor.module, window.location.origin);
                editorUrl.searchParams.set('workbench', new URL(import.meta.url).pathname);
                const [module, ui] = await Promise.all([import(/* @vite-ignore */ editorUrl.href), import(/* @vite-ignore */ withBase('/static/assets/plugin_uikit.js'))]);
                if (disposed || !host.current)
                    return;
                context.current = { ...current.current, draftId, toolId: descriptor.tool_id,
                    createStructureViewer,
                    mountField: (container, path, options={}) => {
                        const root = createRoot(container);
                        let disposed = false;
                        const field = {update:()=>{
                            if(disposed)return;
                            let schema = descriptor.schema;
                            for(const part of path){const resolved=concrete(schema,descriptor.schema);schema=typeof part==='number'?(resolved.items||{}):(resolved.properties?.[part]||{});}
                            const value = options.getValue ? options.getValue() : path.reduce<unknown>((v,k)=>(v as Record<string,unknown>|undefined)?.[k],current.current.config);
                            root.render(<SchemaField name={String(path.at(-1))} schema={{...schema,...(options.title?{title:options.title}:{})}} root={descriptor.schema} path={path} value={value} ports={descriptor.inputs} errors={current.current.errors} onBusy={current.current.onBusy} onChange={v=>{
                                if(options.onChange)options.onChange(v);
                                else{const top=String(path[0]);const data=structuredClone(current.current.config[top]||{});let parent=data as Record<string,unknown>;for(const k of path.slice(1,-1))parent=parent[k] as Record<string,unknown>;parent[String(path.at(-1))]=v;current.current.onChange({[top]:data});}
                                field.update();
                            }}/>);
                        },dispose:()=>{if(!disposed){disposed=true;root.unmount();mountedFields.current.delete(field)}}};
                        mountedFields.current.add(field);field.update();return field;
                    }, apiGet, apiPost, ui, signal: controller.signal, setBusy: current.current.onBusy, goToInputs, setDirty: (dirty: boolean, patch?: ConfigData) => current.current.onChange({ ...patch, __gui_editor_state: { ...(current.current.config.__gui_editor_state as object || {}), [editor.id]: { dirty } } }) };
                const mounted = await module[editor.export](host.current, context.current);
                if (disposed) {
                    mounted?.dispose?.();
                    return;
                }
                instance.current = mounted;
            }
            catch (e) {
                if (!disposed)
                    setError((e as Error).message);
            }
        })();
        return () => { disposed = true; controller.abort(); instance.current?.dispose?.(); mountedFields.current.forEach(field=>field.dispose()); instance.current = undefined; host.current?.replaceChildren(); };
    }, [editor.module, editor.export, draftId, createStructureViewer]);
    useEffect(() => {
        if (context.current) {
            context.current = { ...context.current, config, onChange, errors };
            instance.current?.update?.(context.current);
            mountedFields.current.forEach(field=>field.update());
        }
    }, [config, onChange, errors]);
    return <>{error && <Notice tone="error">Editor unavailable: {error}</Notice>}<div className="specialized-editor" ref={host}/>{viewers}</>;
}
const builtinEditors = new Map([
    ['structure/ligandmpnn', {
        component: LigandMPNNEditor,
        updateDraft: updateLigandMPNNDraft,
        methodInputs: ['variants'],
        spec: {id:'structure-review', title:'Structure review', module:'', export:'', config_fields:['residues','expected_sha256']},
    }],
]);

export function JobBuilderPage({ toolId, step, catalog, onNavigate }: {
    catalog?: {path: string; label: string};
    toolId: string;
    step: string;
    onNavigate: (path: string) => void;
}) {
    const resource = useResource<ToolDescriptor>(`/api/v1/gui/tools/${toolId}`), backends = useResource<Backends>('/api/v1/gui/backends');
    const builtin = builtinEditors.get(toolId);
    const descriptor = useMemo<ToolDescriptor | null>(() => {
        const data = resource.data;
        if (data?.tool_id !== toolId) return null;
        return builtin ? {...data, editors:[...data.editors,builtin.spec]} : data;
    }, [resource.data,toolId,builtin]);
    const [config, setConfig] = useState<ConfigData>({}), [ready, setReady] = useState(false), [errors, setErrors] = useState<FieldError[]>([]), [message, setMessage] = useState(''), [busy, setBusy] = useState(false), [ioCount, setIoCount] = useState(0), [saved, setSaved] = useState(true), [validated, setValidated] = useState(false);
    const [review, setReview] = useState<{rows:Record<string,unknown>;warnings:string[]}|null>(null);
    const [profileDialog, setProfileDialog] = useState(false), [profileName, setProfileName] = useState(''), [profileError, setProfileError] = useState('');
    const importInput = useRef<HTMLInputElement>(null);
    const draftIdentity = useRef(createIntentId());
    const intent = useRef(createIntentId()), request = useRef<AbortController | null>(null);
    const configRef = useRef(config);
    configRef.current = config;
    useEffect(() => {
        if (!descriptor)
            return;
        setConfig({ ...descriptor.defaults, ...(loadDraft(toolId) || {}) });
        setReady(true);
        setErrors([]);
        setMessage('');
        setValidated(false);
        try {
            const stored = JSON.parse(localStorage.getItem(draftKey(toolId)) || 'null');
            intent.current = stored?.idempotency_key || createIntentId();
            draftIdentity.current = stored?.draft_id || createIntentId();
        }
        catch {
            intent.current = createIntentId();
        }
        return () => { request.current?.abort(); setReady(false); };
    }, [descriptor, toolId]);
    const change = useCallback((patch: ConfigData, replace = false) => {
        if (replace)
            draftIdentity.current = createIntentId();
        intent.current = createIntentId();
        setConfig(previous => {
            const next = { ...(replace ? descriptor?.defaults : previous), ...patch };
            if (builtin && !replace) builtin.updateDraft(previous, next);
            Object.keys(next).forEach(key => {
                if (next[key] === undefined)
                    delete next[key];
            });
            try {
                saveDraft(toolId, next, intent.current, draftIdentity.current);
                setSaved(true);
            }
            catch {
                setSaved(false);
            }
            return next;
        });
        setValidated(false);
        setErrors([]);
        setMessage('');
    }, [toolId, descriptor, builtin]);
    const onBusy = useCallback((value: boolean) => setIoCount(n => Math.max(0, n + (value ? 1 : -1))), []);
    const steps = descriptor ? ['inputs', ...descriptor.editors.filter(e => e.placement !== 'inputs').map(e => e.id), 'method', 'compute', 'review'] : ['inputs', 'method', 'compute', 'review'];
    const current = steps.includes(step) ? step : 'inputs', index = steps.indexOf(current);
    const inputKeys = useMemo(() => new Set(descriptor?.inputs.filter(p=>!descriptor.managed_fields.includes(p.config_field)&&!descriptor.editors.some(e=>e.config_fields.includes(p.config_field))).map(p => p.config_field) || []), [descriptor]);
    const settingsFields = new Set(descriptor?.settings?.flatMap(spec=>[spec.config_field,...spec.managed_fields])||[]);
    const managed = new Set(descriptor?.managed_fields || []), compute = new Set(descriptor?.compute_fields || []);
    const schema = descriptor?.schema;
    const properties = schema?.properties || {};
    const validate = async () => {
        request.current?.abort();
        request.current = new AbortController();
        setBusy(true);
        setMessage('');
        try {
            const result = await postJson<{
                valid: boolean;
                errors: FieldError[];
                config: ConfigData | null;
                review?: {rows:Record<string,unknown>;warnings:string[]};
                preparations?:Record<string,unknown>;
            }>(`/api/v1/gui/tools/${toolId}/validate`, { config: configRef.current, preparations: configRef.current.__gui_preparations||{} }, request.current.signal);
            setErrors(result.errors);
            setReview(result.review||null);
            setValidated(result.valid);
            if (result.valid && result.config) {
                const normalized:ConfigData = { ...result.config, ...Object.fromEntries(Object.entries(configRef.current).filter(([key])=>key.startsWith("__gui_"))), __gui_preparations:{...(configRef.current.__gui_preparations as object||{}),...result.preparations} };
                delete normalized.registry_path;
                delete normalized.run_directory;
                setConfig(normalized);
                try {
                    saveDraft(toolId, normalized, intent.current, draftIdentity.current);
                }
                catch {
                    setSaved(false);
                }
            }
            return result.valid;
        }
        catch (e) {
            if (!(e instanceof DOMException && e.name === 'AbortError'))
                setMessage((e as Error).message);
            return false;
        }
        finally {
            setBusy(false);
        }
    };
    useEffect(() => {
        if (current === 'review' && ready)
            void validate();
        return () => request.current?.abort();
    }, [current, ready, toolId]);
    const submit = async () => {
        if (!validated || ioCount)
            return;
        request.current?.abort();
        const controller = new AbortController();
        request.current = controller;
        const submissionIntent = intent.current;
        setBusy(true);
        setMessage('');
        try {
            const result = await postJson<{
                item: {
                    job_id: string;
                };
            }>(`/api/v1/gui/tools/${toolId}/submit`, { config: configRef.current, preparations: configRef.current.__gui_preparations||{}, orchestration: configRef.current.__gui_orchestration||{}, idempotency_key: submissionIntent }, controller.signal);
            if (controller.signal.aborted)
                return;
            clearDraft(toolId, submissionIntent);
            onNavigate(`/jobs/${result.item.job_id}/overview`);
        }
        catch (e) {
            if (controller.signal.aborted)
                return;
            setMessage((e as Error).message);
            if (e instanceof ApiError)
                setErrors(e.errors);
        }
        finally {
            setBusy(false);
        }
    };
    if (resource.error && !descriptor)
        return <Empty title="Tool unavailable"><Notice tone="error">{resource.error}</Notice></Empty>;
    if (!descriptor || !ready || !schema)
        return <Empty title="Loading tool">Loading its configuration model and input contracts…</Empty>;
    const renderFields = (keys: string[]) => keys.map(key => {
        const port = descriptor.inputs.find(p => p.config_field === key);
        return properties[key] && <SchemaField key={key} name={key} schema={properties[key]} root={schema}
            value={config[key]} required={schema.required?.includes(key)} errors={errors}
            ports={descriptor.inputs} port={port} onBusy={onBusy}
            fromJob={Array.isArray(config.__gui_source_job_ids) && config.__gui_source_job_ids.length > 0}
            onChange={(value, linked) => change(inputPatch(key, value, port, config, descriptor.defaults, linked))}/>;
    });
    const visible = (g: ToolDescriptor['groups'][number]) => fieldGroupVisible(g, config);
    const inputGroups = descriptor.groups.filter(g => g.step === 'inputs');
    const choiceKeys = new Set(descriptor.input_choices?.flatMap(c=>c.alternatives.flatMap(a=>a.fields))||[]);
    const assignedInputs = new Set([...inputGroups.flatMap(g => g.fields), ...choiceKeys, ...(builtin?.methodInputs || [])]);
    const methodGroups = descriptor.groups.filter(g => g.step === 'method' && !g.advanced && visible(g));
    const advancedGroups=descriptor.groups.filter(g=>g.step==='method'&&g.advanced&&visible(g));
    const grouped = new Set(descriptor.groups.filter(g => g.step === 'method').flatMap(g => g.fields));
    const advanced = Object.keys(properties).filter(key => !settingsFields.has(key) && !inputKeys.has(key) && !managed.has(key) && !compute.has(key) && key !== 'job_name' && !grouped.has(key) && !descriptor.editors.some(e=>e.config_fields.includes(key)) && !choiceKeys.has(key) && !assignedInputs.has(key));
    const promoteAdvanced = !methodGroups.length && !descriptor.settings?.length;
    const remainingAdvanced = promoteAdvanced ? advanced.slice(8) : advanced;
    const advancedGroupChanges = (group: ToolDescriptor['groups'][number]) => group.fields.filter(key=>config[key]!==undefined&&JSON.stringify(config[key])!==JSON.stringify(descriptor.defaults[key])).length;
    const profile = (name: string) => {
        const selected=computeProfiles().find(p=>p.name===name);
        if(selected)change(selected.config);
    };
    const computePrimary = ['slurm_partition', 'slurm_account', 'slurm_time', 'slurm_cpus_per_task', 'slurm_nodes', 'slurm_ntasks'];
    const saveProfile = () => {
        const name = profileName.trim();
        if (!name)
            return;
        try {
            const profiles = JSON.parse(localStorage.getItem('caddforge:compute-profiles') || '[]');
            const fields = Object.fromEntries([...compute].filter(key => key !== 'distribution' && config[key] !== undefined).map(key => [key, config[key]]));
            localStorage.setItem('caddforge:compute-profiles', JSON.stringify([...profiles.filter((p: {
                    name: string;
                }) => p.name !== name), { name, config: fields }]));
            setProfileDialog(false);
            setProfileName('');
        }
        catch {
            setProfileError('The browser could not save the compute profile.');
        }
    };
    const editor = descriptor.editors.find(e => (e.placement || e.id) === current);
    const setupWarnings = descriptor.setup_warnings || [];
    const warningBanner = setupWarnings.length > 0 && (
        <div className="setup-warnings">
            {setupWarnings.map(({ title, message }) => (
                <Notice key={title + message} tone="warning">
                    <strong>{title}</strong>
                    {message}
                </Notice>
            ))}
        </div>
    );
    return <><div className="page-heading builder-heading"><div style={{ flex: 1 }}><div className="eyebrow" style={{ marginBottom: 7 }}>NEW {descriptor.category.toUpperCase()} JOB</div><input disabled={busy} className="job-name" aria-label="Job name" placeholder="Name this calculation" value={String(config.job_name ?? '')} onChange={e => change({ job_name: e.target.value })}/><p>{descriptor.title} <span className="muted">/</span> Keep every choice with the job.</p></div><input ref={importInput} hidden type="file" accept=".json,.yaml,.yml" aria-label="Import configuration" onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file)
                return;
            if (file.size > 1024 * 1024) {
                setMessage('Configuration files must be smaller than 1 MB.');
                return;
            }
            setBusy(true);
            try {
                const result = await postJson<{
                    config: ConfigData;
                }>(`/api/v1/gui/tools/${toolId}/import`, { document: await file.text() });
                change(result.config, true);
            }
            catch (error) {
                setMessage((error as Error).message);
            }
            finally {
                setBusy(false);
            }
        }}/><Button kind="sm" icon="upload" disabled={busy || ioCount > 0} onClick={() => importInput.current?.click()}>Import YAML / JSON</Button><span className="saved"><Icon name={saved ? 'check' : 'info'}/>{saved ? 'Draft saved' : 'Draft kept in this session'}</span></div>
        {warningBanner}
        <div className="stepper" aria-label="Job setup steps">{steps.map((item, i) => <React.Fragment key={item}>{i > 0 && <span className="step-line"/>}<button disabled={ioCount > 0 || busy} className={`step ${i === index ? 'active' : i < index ? 'complete' : ''}`} aria-current={i === index ? 'step' : undefined} onClick={() => onNavigate(`/new/${toolId}/${item}`)}><span className="step-circle">{i < index ? <Icon name="check"/> : i + 1}</span>{descriptor.editors.find(e => e.id === item)?.title || item[0].toUpperCase() + item.slice(1)}</button></React.Fragment>)}</div>{message && <div style={{ marginBottom: 17 }}><Notice tone="error">{message}</Notice></div>}<div className={`builder-grid ${editor ? 'wide' : ''}`}><div><section className="panel"><div className="panel-head"><div><h2>{current === 'inputs' ? 'Choose your inputs' : current === 'compute' ? 'Choose where to run' : current === 'review' ? 'Review your job' : editor ? editor.title : 'Define the calculation'}</h2><p>{current === 'compute' ? 'The same compute settings for every tool.' : current === 'review' ? 'Validate the resolved configuration before submitting.' : descriptor.description}</p></div>{current === 'review' && <Button kind="sm" icon="download" onClick={() => downloadFile(`${toolId.replace('/', '-')}.yaml`, configYaml(Object.fromEntries(Object.entries(config).filter(([key]) => !key.startsWith('__gui_')))), 'text/yaml')}>Export YAML</Button>}</div><div className="panel-body">{current === 'inputs' && <div className="fields">{descriptor.input_choices?.map(choice=><InputAlternatives key={choice.id} choice={choice} config={config} onChange={change} renderFields={renderFields} properties={properties} errors={errors}/>)}{inputGroups.filter(g => !g.advanced && visible(g)).map(g => <section className="field full setup-input-group" key={g.title}><h3>{g.title}</h3>{g.description && <p className="muted small">{g.description}</p>}<div className="fields">{renderFields(g.fields)}</div></section>)}{renderFields([...inputKeys].filter(k => !assignedInputs.has(k)))}{inputGroups.filter(g => g.advanced && visible(g)).map(g => <details className="advanced field full" key={g.title}><summary>{g.title}</summary><div className="fields">{renderFields(g.fields)}</div></details>)}<PreparationSetup descriptor={descriptor} config={config} onChange={change} onBusy={onBusy} errors={errors}/>{!inputKeys.size && !editor && <Notice>This tool has no declared file inputs. Continue to its method settings.</Notice>}</div>}{current === 'method' && <><StructuredSettings descriptor={descriptor} config={config} onChange={change} onBusy={onBusy} errors={errors}/>{methodGroups.map(group => <section key={group.title} style={{ marginBottom: 23 }}><h3 style={{ marginBottom: 15 }}>{group.title}</h3>{group.description && <p className="muted small">{group.description}</p>}<div className="fields">{renderFields(group.fields)}</div></section>)}{advancedGroups.map(group=><details className="advanced" key={group.title}><summary>{group.title}{advancedGroupChanges(group)>0&&` · ${advancedGroupChanges(group)} changed`}</summary>{group.description&&<p className="muted small">{group.description}</p>}<div className="fields">{renderFields(group.fields)}</div></details>)}{promoteAdvanced && <div className="fields">{renderFields(advanced.slice(0, 8))}</div>}{remainingAdvanced.length>0&&<details className="advanced"><summary>Advanced method settings <span className="muted small">All remaining configuration fields</span></summary><div className="fields">{renderFields(remainingAdvanced)}</div></details>}</>}{current === 'compute' && <><div className="backend-cards">{descriptor.backends.map(backend => <button key={backend} className={`backend-card ${config.backend === backend ? 'active' : ''}`} disabled={!backends.data?.available.includes(backend)} onClick={() => change({ backend })} title={backends.data?.details[backend]?.reason || ''}><Icon name={backend === 'local' ? 'monitor' : 'server'}/><span><strong>{backend === 'local' ? 'Local machine' : 'Slurm cluster'}</strong><small>{backends.data?.details[backend]?.reason || (backend === 'local' ? 'Use this machine’s resources' : 'Submit to the scheduler')}</small></span><i className="radio-dot"/></button>)}</div>{backends.error && <Notice tone="warning">{backends.error}</Notice>}{config.backend === 'slurm' && <><div className="compute-profile"><Icon name="sliders"/><div><h4>Compute profile</h4><p className="muted small">Reuse a resource setup across tools.</p></div><select aria-label="Compute profile" defaultValue="" onChange={e => { profile(e.target.value); e.target.value = ''; }}><option value="">Apply a profile…</option><option value="gpu">GPU · short</option><option value="cpu">CPU · standard</option>{(() => {
                    try {
                        return JSON.parse(localStorage.getItem('caddforge:compute-profiles') || '[]').map((p: {
                            name: string;
                        }) => <option key={p.name} value={p.name}>{p.name}</option>);
                    }
                    catch {
                        return [];
                    }
                })()}</select></div><div className="fields">{renderFields(computePrimary)}</div><div className="section-break"><div className="fields">{renderFields(['sbatch_options'])}</div><p className="muted small">GPU and memory requests use scheduler options such as --gres=gpu:1 and --mem=32G.</p></div></>}{compute.has('distribution') && <section className="section-break"><h3>Distribute work</h3><p className="muted small">Split the declared input into tasks and collect their results under one parent job. Local tasks run serially.</p><div className="fields">{renderFields(['distribution'])}</div></section>}<details className="advanced"><summary>{config.backend === 'slurm' ? 'Environment and advanced compute settings' : 'Job and runtime settings'}</summary><div className="fields">{renderFields([...compute].filter(key => key !== 'backend' && key !== 'distribution' && (config.backend === 'slurm' ? !computePrimary.includes(key) && key !== 'sbatch_options' : !key.startsWith('slurm_') && key !== 'sbatch_options')))}</div></details><PreparationSetup compute descriptor={descriptor} config={config} onChange={change} onBusy={onBusy} errors={errors}/>{config.backend === 'slurm' && Object.values(config.__gui_preparations||{}).some((value:any)=>value.enabled) && descriptor.orchestration_schema && <details className="advanced"><summary>Pipeline coordinator compute</summary><p className="muted small">A separate Slurm allocation advances this pipeline. Defaults use one CPU and inherit the first stage’s partition, account and environment. Set a wall time covering the whole pipeline.</p><SchemaField name="orchestration" schema={descriptor.orchestration_schema} root={descriptor.orchestration_schema} value={config.__gui_orchestration||{}} onChange={value=>change({__gui_orchestration:value})} onBusy={onBusy} errors={errors}/></details>}{config.backend === 'slurm' && <Button kind="sm quiet" icon="plus" onClick={() => { setProfileError(''); setProfileDialog(true); }}>Save compute profile</Button>}</>}{editor && builtin && editor === builtin.spec && <builtin.component config={config} onChange={change}/>}{editor && editor !== builtin?.spec && <SetupEditor goToInputs={() => onNavigate(`/new/${toolId}/inputs`)} descriptor={descriptor} draftId={draftIdentity.current} editor={editor} config={config} onChange={change} errors={errors} onBusy={onBusy}/>} {current === 'review' && <><PreparationSetup review descriptor={descriptor} config={config} onChange={change} onBusy={onBusy} errors={errors}/>{review&&<section><dl className="definition-list">{Object.entries(review.rows).map(([key,value])=><React.Fragment key={key}><dt>{key}</dt><dd>{value===null?'Complete ensemble':typeof value==='object'?JSON.stringify(value):String(value)}</dd></React.Fragment>)}</dl>{review.warnings.map((w,i)=><Notice key={i}>{w}</Notice>)}</section>}<div className="review-grid">{[['Inputs', [...inputKeys]], ['Method', Object.keys(config).filter(k => !inputKeys.has(k) && !compute.has(k) && !managed.has(k) && !settingsFields.has(k) && k !== 'job_name' && !k.startsWith('__gui_'))], ['Compute', ['backend', ...computePrimary, 'sbatch_options', ...(compute.has('distribution') ? ['distribution'] : [])]]].map(([title, keys]) => <section className="review-item" key={String(title)}><h4>{String(title).toUpperCase()}</h4><dl className="definition-list">{(keys as string[]).filter(k => config[k] !== null && config[k] !== undefined).map(k => <React.Fragment key={k}><dt>{fieldLabel(k, properties[k]?.title)}</dt><dd>{typeof config[k] === 'object' ? JSON.stringify(config[k]) : String(config[k])}</dd></React.Fragment>)}</dl></section>)}</div>{config.__gui_orchestration && <div className="review-item"><h4>Pipeline coordinator</h4><pre className="code">{configYaml(config.__gui_orchestration)}</pre></div>}<div className="section-break"><h3>Configuration validation</h3>{busy ? <p className="muted">Validating…</p> : validated ? <div className="validation-line"><Icon name="circleCheck"/>Configuration validated with {descriptor.title}’s model.</div> : <Button kind="sm" icon="refresh" onClick={() => void validate()}>Validate configuration</Button>}{errors.map((error, i) => <div key={i} style={{ marginTop: 9 }}><Notice tone="error"><strong>{error.loc.join('.') || 'Configuration'}</strong>: {error.msg}</Notice></div>)}</div><details className="advanced"><summary>View complete configuration</summary><pre className="code">{configYaml(Object.fromEntries(Object.entries(config).filter(([key]) => !key.startsWith('__gui_'))))}</pre></details></>}</div></section><div className="builder-footer"><Button icon="back" kind="quiet" onClick={() => onNavigate(index > 0 ? `/new/${toolId}/${steps[index - 1]}` : catalog?.path ?? '/tools')}>{index > 0 ? 'Back' : catalog ? `${catalog.label} tools` : 'All tools'}</Button><div className="flex"><span className="small muted">{ioCount ? 'Preparing inputs…' : current === 'review' ? 'Configuration is retained with the job.' : 'Changes saved automatically'}</span><Button icon={current === 'review' ? 'play' : 'arrow'} kind="primary" disabled={busy || ioCount > 0 || (current === 'review' && !validated)} onClick={() => current === 'review' ? void submit() : onNavigate(`/new/${toolId}/${steps[index + 1]}`)}>{busy ? 'Working…' : current === 'review' ? 'Submit job' : 'Continue'}</Button></div></div></div>{!editor && <aside className="panel builder-summary"><div className="summary-tool"><ToolMark icon={descriptor.icon}/><div><strong>{descriptor.title}</strong><small className="muted" style={{ display: 'block' }}>{descriptor.category}</small></div></div><div className="summary-section">
        <h4>Inputs</h4>
        {Array.from(inputKeys).flatMap(key => {
            const value = config[key];
            const paths = (Array.isArray(value) ? value : [value]).filter(path => typeof path === 'string' && path);
            return paths.map((path, index) => <div className="summary-line" key={`${key}-${index}`}>
                <Icon name="file"/><div><strong title={path}>{pathBasename(path)}</strong>
                <small>{fieldLabel(key, properties[key]?.title)}</small></div>
            </div>);
        })}
    </div>
    <div className="summary-section">
        <h4>Compute</h4>
        {(config.backend === 'slurm' ? ['backend', 'slurm_partition', 'slurm_cpus_per_task'] : ['backend'])
            .filter(key => config[key] !== null && config[key] !== undefined && config[key] !== '')
            .map(key => <div className="summary-line" key={key}>
                <Icon name="server"/><div><strong>{String(config[key])}</strong>
                <small>{fieldLabel(key, properties[key]?.title)}</small></div>
            </div>)}
    </div><div className="summary-section"><span className="small muted">Drafts stay in this browser.</span></div></aside>}</div>{profileDialog && <Modal title="Save compute profile" onClose={() => setProfileDialog(false)} actions={<><Button onClick={() => setProfileDialog(false)}>Cancel</Button><Button kind="primary" disabled={!profileName.trim()} onClick={saveProfile}>Save profile</Button></>}><div className="field"><label htmlFor="profile-name">Profile name</label><input id="profile-name" value={profileName} placeholder="e.g. GPU screening" onChange={e => setProfileName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter')
        saveProfile(); }}/></div><p className="muted small">Reuse these compute settings in any tool.</p>{profileError && <Notice tone="error">{profileError}</Notice>}</Modal>}</>;
}
