import { LigandMPNNResults } from '../components/LigandMPNN';
import {ResultActions} from '../components/ResultActions';
import {StructureResults} from '../components/StructureResults';
import { ResumeJobButton } from '../components/ResumeJobButton';
import {useJobProgress} from '../lib/progress';
import {ProgressReport} from '../components/ProgressReport';
import React, { useEffect, useRef, useState } from 'react';
import { apiGet, apiPost, downloadArtifact, JobDetail, JobSummary, subscribeToLogs, withBase, BASE_PATH } from '../lib/api';
import { useResource } from '../lib/hooks';
import type { Analysis, ConfigData, ResultRow } from '../lib/types';
import {createIntentId} from '../lib/ids';
import { configYaml } from '../lib/schema';
import { Badge, Button, downloadFile, elapsed, Empty, IconButton, Modal, Notice, relativeTime } from '../components/WorkbenchUI';
import { Icon } from '../components/Icon';
import { AnalysisImage, ComparisonResults, NetworkResults } from '../components/AnalysisViews';
import { TrajectoryResults } from '../components/TrajectoryResults';
import {MatrixResults} from '../components/MatrixResults';
import { SeriesResults } from '../components/SeriesChart';
import { MolecularViewer } from '../components/MolecularViewer';
import { DeleteJobButton } from '../components/DeleteJobButton';
import { JobCancelButton } from '../components/JobCancelButton';
import { saveDraft } from './JobBuilderPage';
function Results({ job, revision, onNavigate }: {
    onNavigate: (path: string) => void;
    job: JobDetail;
    revision: number;
}) {
    const [actionError, setActionError] = useState(''), [actionBusy, setActionBusy] = useState(false);
    const startAction = async (id: string) => {
        setActionBusy(true); setActionError('');
        try {
            const draft = await apiPost<{tool_id: string; config: ConfigData}>(`/api/v1/jobs/${job.job_id}/result-actions/${id}`, {});
            saveDraft(draft.tool_id, draft.config);
            onNavigate(`/new/${draft.tool_id}/inputs`);
        } catch (e) {setActionError(e instanceof Error ? e.message : 'Unable to prepare analysis');}
        finally {setActionBusy(false);}
    };
    const [matrixRow,setMatrixRow]=useState(0),[matrixColumn,setMatrixColumn]=useState(0);
    const [viewId,setViewId]=useState(''), [groupId,setGroupId]=useState(''), [groupOffset,setGroupOffset]=useState(0);
    useEffect(()=>{setMatrixRow(0);setMatrixColumn(0)},[viewId,groupId,groupOffset]);
    const [search, setSearch] = useState(''), [offset, setOffset] = useState(0), [best, setBest] = useState(false), [sort, setSort] = useState(''), [ascending, setAscending] = useState(true), [selection, setSelection] = useState(''), [split, setSplit] = useState(40);
    const params = new URLSearchParams({ limit: '25', offset: String(offset), search, best_per_ligand: String(best), ascending: String(ascending), view_id:viewId, group_id:groupId, group_offset:String(groupOffset),matrix_row_offset:String(matrixRow),matrix_column_offset:String(matrixColumn) });
    if (sort)
        params.set('sort', sort);
    const { data, error, loading } = useResource<Analysis>((job.status === 'COMPLETED'||job.terminal_diagnostics&&['FAILED','CANCELLED'].includes(job.status)) ? `/api/v1/jobs/${job.job_id}/analysis?${params}` : null, revision);
    const pendingPage=useRef<{offset:number;last:boolean}|null>(null);
    const requestedPage=pendingPage.current&&pendingPage.current.offset===data?.offset?pendingPage.current:null;
    const row = (requestedPage?(requestedPage.last?data?.items.at(-1):data?.items[0]):undefined)||data?.items.find(item => (item.alignment_id || item.pose_id) === selection) || data?.items[0] || null;
    useEffect(()=>{if(requestedPage&&row){pendingPage.current=null;setSelection(String(row.alignment_id || row.pose_id))}},[data]);
    const relative = (delta: number) => { const items = data?.items || []; if (!items.length)
        return; const i = Math.max(0, items.indexOf(row!)); const next = i + delta; if (next < 0 && offset > 0) {
        pendingPage.current={offset:Math.max(0,offset-25),last:true};
        setOffset(v => Math.max(0, v - 25));
        setSelection('');
    }
    else if (next >= items.length && data && offset + 25 < data.total) {
        pendingPage.current={offset:offset+25,last:false};
        setOffset(v => v + 25);
        setSelection('');
    }
    else if (items[next])
        setSelection(String(items[next].alignment_id || items[next].pose_id)); };
    const layout = useRef<HTMLDivElement>(null);
    const drag = useRef(false);
    useEffect(() => { const move = (e: PointerEvent) => { if (!drag.current || !layout.current)
        return; const bounds = layout.current.getBoundingClientRect(); setSplit(Math.max(30, Math.min(58, (e.clientX - bounds.left) / bounds.width * 100))); }; const end = () => { drag.current = false; }; document.addEventListener('pointermove', move); document.addEventListener('pointerup', end); document.addEventListener('pointercancel', end); return () => { document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', end); document.removeEventListener('pointercancel', end); }; }, []);
    if (job.status !== 'COMPLETED' && !(job.terminal_diagnostics&&['FAILED','CANCELLED'].includes(job.status)))
        return <Empty title={job.status === 'FAILED' ? 'Results are unavailable' : 'Results will appear here'}>Published results become available when execution and output verification finish.</Empty>;
    if (error && !data)
        return <Notice tone="error">{error}</Notice>;
    if (!data)
        return <Empty title="Loading results">Reading the committed result and its declared artifacts…</Empty>;
    const exportPage = () => { const columns = data.columns.map(c => c.key); const escape = (v: unknown) => JSON.stringify(String(v ?? '')); downloadFile('result-page.csv', columns.map(escape).join(',') + '\n' + data.items.map(item => columns.map(k => escape(item[k])).join(',')).join('\n'), 'text/csv'); };
    return <>{data.primary_job_id&&<section className="panel" style={{marginBottom:20}}><div className="panel-head"><h3>Calculation results and analysis</h3><Button kind="primary" onClick={()=>onNavigate(`/jobs/${data.primary_job_id}/results`)}>Open calculation results</Button></div><p className="panel-body muted">Preparation and calculation use their own committed diagnostics. Open the calculation for its scientific result views and analysis actions.</p></section>}{!!data.structures?.length&&<StructureResults structures={data.structures}/>} {data.diagnostic_only&&<Notice tone="warning">This workflow did not complete successfully. These are committed outcomes and diagnostics; no complete-ensemble result is implied.</Notice>}
        {data.views?.length&&<section className="panel" style={{marginBottom:18}}><div className="panel-body flex"><label>Result view <select aria-label="Result view" value={data.view_id} onChange={e=>{setViewId(e.target.value);setGroupId('');setGroupOffset(0);setOffset(0);setSort('');}}>{data.views.map(v=><option key={v} value={v}>{v[0].toUpperCase()+v.slice(1)}</option>)}</select></label>
        <label>Recorded source / profile <select aria-label="Result group" value={data.group_id} onChange={e=>{setGroupId(e.target.value);setOffset(0);setSort('');}}>{data.groups?.map(g=><option key={g.id} value={g.id}>{g.label}</option>)}</select></label>
        <Button kind="sm" disabled={!data.group_offset} onClick={()=>{setGroupId('');setGroupOffset(Math.max(0,groupOffset-50));}}>Previous groups</Button><Button kind="sm" disabled={(data.group_offset||0)+(data.groups?.length||0)>=(data.groups_total||0)} onClick={()=>{setGroupId('');setGroupOffset(groupOffset+50);}}>More groups</Button></div></section>}
        {data.views?.length&&data.kind==='table'&&Object.keys(data.metrics).length>0&&<section className="panel" style={{marginBottom:18}}><div className="panel-head"><h3>Recorded diagnostics</h3></div><div className="panel-body"><dl className="definition-list">{Object.entries(data.metrics).map(([key,value])=><React.Fragment key={key}><dt>{key.replaceAll('_',' ')}</dt><dd>{value===null?'Unavailable':typeof value==='object'?JSON.stringify(value):String(value)}</dd></React.Fragment>)}</dl></div></section>}
        {actionError && <Notice tone="error">{actionError}</Notice>}{!!data.actions?.length && <section className="panel" style={{marginBottom: 20}}><div className="panel-head"><div><h3>Continue with these results</h3><p>Prepare a separate job using the exact published artifacts.</p></div><ResultActions actions={data.actions} busy={actionBusy} onAction={id=>void startAction(id)}/></div></section>}{!!data.related_analyses?.length && <section className="panel" style={{marginBottom: 20}}><div className="panel-head"><h3>Related analyses</h3><span>{data.related_analyses_total} jobs</span></div><div className="panel-body">{data.related_analyses.map(item => <div className="between" key={item.job_id}><button className="text-link" onClick={() => onNavigate(`/jobs/${item.job_id}/results`)}>{item.title}</button><Badge status={item.status}/></div>)}</div></section>}{!!data.source_job_ids?.length && <div className="flex" style={{marginBottom: 20}}>Source jobs {data.source_job_ids.map(id => <button key={id} className="text-link" onClick={() => onNavigate(`/jobs/${id}/results`)}>{id}</button>)}</div>}{data.downloads && data.downloads.length > 0 && <div className="result-downloads">{data.downloads.map(file=><Button key={file.url} icon="download" onClick={()=>void downloadArtifact(file.url,file.name).catch(e=>setActionError(e.message))}>{file.label}</Button>)}</div>}{data.comparison && <ComparisonResults key={data.group_id} comparison={data.comparison}/>} {!!data.trajectories?.length && <TrajectoryResults previews={data.trajectories}/>} {!!data.matrices?.length&&<MatrixResults matrices={data.matrices} onPage={(row,column)=>{setMatrixRow(row);setMatrixColumn(column)}}/>}{!!data.series?.length && <SeriesResults series={data.series}/>}{data.network && <div style={{ marginBottom: 20 }}><NetworkResults key={job.job_id} network={data.network} openDiagnostics={data.views?.includes('Diagnostics') ? group => {
            setViewId('Diagnostics'); setGroupId(group); setGroupOffset(0); setOffset(0);
        } : undefined}/></div>}{data.images?.length ? <div className="analysis-images">{data.images.map(image => <AnalysisImage key={image.url} {...image}/>)}</div> : null}{error && <Notice tone="warning">{error} Previously loaded results remain visible.</Notice>}{data.warnings.map((w, i) => <div style={{ marginBottom: 14 }} key={i}><Notice tone="warning">{w}</Notice></div>)}{data.kind === 'alignments' && <section className="panel" style={{marginBottom:20}}><div className="panel-head"><h3>Similarity summary</h3></div><div className="panel-body"><dl className="definition-list">{Object.entries(data.metrics).map(([key,value])=><React.Fragment key={key}><dt>{key.replace(/_/g,' ')}</dt><dd>{value == null ? '—' : String(value)}</dd></React.Fragment>)}</dl></div></section>}{data.kind === 'poses' || data.kind === 'alignments' || data.kind === 'table' ? <div ref={layout} className={`result-layout ${['poses','alignments'].includes(data.kind) ? '' : 'table-only'}`} style={['poses','alignments'].includes(data.kind) ? { '--split': `${split}%`, gridTemplateColumns: `minmax(270px,${split}fr) 18px minmax(310px,${100 - split}fr)` } as React.CSSProperties : undefined}><section className="panel"><div className="result-table-head"><div className="between"><h3>{['poses','alignments'].includes(data.kind) ? (data.kind === 'alignments' ? 'Molecular alignments' : 'Binding poses') : 'Result table'}</h3><span className="tag">{data.total} results</span></div><div className="searchbox"><Icon name="search"/><input type="search" aria-label="Search result rows" placeholder={data.kind==='poses'?'Find a ligand or pose…':'Find a result…'} value={search} onChange={e => { setSearch(e.target.value); setOffset(0); }}/></div><div className="result-options">{data.kind==='poses'&&<><button className={!best ? 'active' : ''} onClick={() => { setBest(false); setOffset(0); }}>All poses</button><button className={best ? 'active' : ''} onClick={() => { setBest(true); setOffset(0); }}>First-ranked per ligand</button></>}<span style={{ flex: 1 }}/><IconButton icon="download" label="Export the current result page" onClick={exportPage}/></div></div><div className="table-scroll"><table className="data-table results-table"><thead><tr>{data.columns.map(column => <th key={column.key}><button onClick={() => { setSort(column.key); setAscending(sort === column.key ? !ascending : column.ascending !== false); setOffset(0); }}>{column.label} {sort === column.key ? (ascending ? '↑' : '↓') : ''}{column.unit && <span style={{ display: 'block', fontSize: 8, textTransform: 'none' }}>{column.unit}</span>}</button></th>)}</tr></thead><tbody>{!data.items.length&&<tr><td colSpan={data.columns.length} className="muted">No matching results.</td></tr>}{data.items.map((item, index) => <tr key={String(item.pose_id || index)} className={row === item ? 'selected' : ''} aria-selected={row === item} tabIndex={0} onClick={() => setSelection(String(item.alignment_id || item.pose_id))} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setSelection(String(item.alignment_id || item.pose_id));
    } if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        relative(e.key === 'ArrowRight' ? 1 : -1);
    } }}>{data.columns.map(column => <td key={column.key}>{item[column.key] === null || item[column.key] === undefined || item[column.key] === '' ? '—' : String(item[column.key])}</td>)}</tr>)}</tbody></table></div><div className="table-pagination"><span>{loading ? 'Loading…' : `${data.total ? offset + 1 : 0}–${Math.min(offset + data.items.length, data.total)} of ${data.total}`}</span><div className="flex"><IconButton icon="back" label="Previous results page" disabled={offset === 0 || loading} onClick={() => setOffset(v => Math.max(0, v - 25))}/><IconButton icon="arrow" label="Next results page" disabled={offset + 25 >= data.total || loading} onClick={() => setOffset(v => v + 25)}/></div></div></section>{['poses','alignments'].includes(data.kind) && <><div className="result-splitter" role="separator" aria-label="Resize results panels" aria-orientation="vertical" aria-valuemin={30} aria-valuemax={58} aria-valuenow={Math.round(split)} tabIndex={0} onPointerDown={e => { e.preventDefault(); drag.current = true; }} onKeyDown={e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        setSplit(v => Math.max(30, Math.min(58, v + (e.key === 'ArrowLeft' ? -2 : 2))));
    } }}/><div><MolecularViewer row={row}/><div className="view-navigation"><span>{row?.alignment_id || row?.pose_id || 'No selection'}</span><div className="flex"><Button kind="sm" icon="back" onClick={() => relative(-1)}>Previous</Button><Button kind="sm" icon="arrow" onClick={() => relative(1)}>Next</Button></div></div></div></>}</div> : <section className="panel"><div className="panel-head"><h3>Result metrics</h3><Button icon="download" kind="sm" onClick={() => downloadFile('result-metrics.json', JSON.stringify(data.metrics, null, 2), 'application/json')}>Export</Button></div><div className="panel-body"><dl className="definition-list">{Object.entries(data.metrics).map(([key, value]) => <React.Fragment key={key}><dt>{key.replace(/_/g, ' ')}</dt><dd>{typeof value === 'object' ? JSON.stringify(value) : String(value)}</dd></React.Fragment>)}</dl>{!Object.keys(data.metrics).length && <p className="muted">No scalar metrics were recorded. Inspect the configuration and published files.</p>}</div></section>}</>;
}
function Logs({ job }: {
    job: JobDetail;
}) {
    const [source, setSource] = useState<'all' | 'stdout' | 'stderr'>('all'), [lines, setLines] = useState<string[]>([]), [query, setQuery] = useState(''), [online, setOnline] = useState(true), [follow, setFollow] = useState(true);
    const scroll = useRef<HTMLDivElement>(null);
    useEffect(() => { setLines([]); const sub = subscribeToLogs(job.job_id, source, line => setLines(old => [...old.slice(-1999), line]), { tailKb: 128, onReset: () => setLines([]), onConnection: setOnline }); return () => sub.close(); }, [job.job_id, source]);
    useEffect(() => { if (follow && scroll.current)
        scroll.current.scrollTop = scroll.current.scrollHeight; }, [lines, follow]);
    return <section className="panel">{!online && <Notice tone="warning">Log connection interrupted; reconnecting. Loaded lines are retained.</Notice>}<div className="log-toolbar"><select aria-label="Log stream" value={source} onChange={e => setSource(e.target.value as 'all' | 'stdout' | 'stderr')}><option value="all">Activity & output · All declared tasks</option><option value="stdout">Stdout · All declared tasks</option><option value="stderr">Stderr · All declared tasks</option></select><div className="searchbox"><Icon name="search"/><input type="search" aria-label="Search log lines" placeholder="Find in logs…" value={query} onChange={e => setQuery(e.target.value)}/></div><label className="check-field"><input type="checkbox" checked={follow} onChange={e => setFollow(e.target.checked)}/>Follow</label><IconButton icon="download" label="Export visible log tail" onClick={() => downloadFile(`${job.job_id}-${source}-tail.log`, lines.join('\n'))}/></div><div className="log-pane" ref={scroll} tabIndex={0} aria-label="Job log tail">{lines.filter(line => line.toLowerCase().includes(query.toLowerCase())).map((line, i) => <div className={`log-line ${/\b(ERROR|Traceback)\b/.test(line) ? 'error' : ''}`} key={i}><span className="line-number">{i + 1}</span><span>{line}</span></div>)}{!lines.length && <span>Waiting for log output. Queued tasks may not have logs yet.</span>}</div><div className="panel-foot"><span>Recent output · Up to 2,000 lines</span><span>{lines.length} lines loaded</span></div></section>;
}
export function WorkbenchJobPage({ jobId, tab, revision, onNavigate }: {
    jobId: string;
    tab: string;
    revision: number;
    onNavigate: (path: string) => void;
}) {
    const retryIntent=useRef(createIntentId());
    useEffect(()=>{try{const key=`caddforge:retry:${withBase('/')}:${jobId}`;retryIntent.current=sessionStorage.getItem(key)||retryIntent.current;sessionStorage.setItem(key,retryIntent.current)}catch{}},[jobId]);
    const [taskPage,setTaskPage]=useState(0);
    const [localRevision, setLocalRevision] = useState(0), [error, setError] = useState(''), [working, setWorking] = useState(false), [confirm, setConfirm] = useState(false);
    const monitoring = useJobProgress([jobId], revision + localRevision);
    const resource = useResource<JobDetail>(`/api/v1/jobs/${encodeURIComponent(jobId)}?include_tool_specific_artifacts=true`, revision + localRevision);
    const job = resource.data?.job_id === jobId ? resource.data : null;
    const tasks = useResource<{
        job_id: string; items: JobSummary[]; total:number; status_counts: Record<string, number>;
    }>(`/api/v1/jobs/${encodeURIComponent(jobId)}/tasks?limit=50&offset=${taskPage*50}`, revision + localRevision);
    const childMonitoring = useJobProgress(tasks.data?.items.map(child=>child.job_id)||[], revision + localRevision);
    const recorded = useResource<{
        tool_id: string;
        config: ConfigData;
    }>(tab === 'configuration' ? `/api/v1/jobs/${encodeURIComponent(jobId)}/configuration` : null);
    const clone = async () => { setWorking(true); try {
        const record = await apiGet<{
            tool_id: string;
            config: ConfigData;
        }>(`/api/v1/jobs/${jobId}/configuration`);
        const config: ConfigData = { ...record.config, job_name: `${job?.job_name || jobId} · copy` };
        delete config.registry_path;
        delete config.run_directory;
        saveDraft(record.tool_id, config);
        onNavigate(`/new/${record.tool_id}/review`);
    }
    catch (e) {
        setError((e as Error).message);
    }
    finally {
        setWorking(false);
    } };
    const action = async (name: string) => { setWorking(true); setError(''); try {
        const response = await apiPost<{
            item?: JobSummary;
        }>(`/api/v1/jobs/${jobId}/${name}`,name==='restart'?{body:JSON.stringify({idempotency_key:retryIntent.current})}:undefined);
        if (response.item && name === 'restart')
            onNavigate(`/jobs/${response.item.job_id}/overview`);
        else
            setLocalRevision(v => v + 1);
        setConfirm(false);
    }
    catch (e) {
        setError((e as Error).message);
    }
    finally {
        setWorking(false);
    } };
    if (!job)
        return <Empty title={resource.error ? 'Unable to load this job' : 'Loading job'}>{resource.error || 'Reading the job registry and its execution evidence…'}</Empty>;
    const current = ['overview', 'results', 'logs', 'configuration', 'files'].includes(tab) ? tab : job.status === 'COMPLETED' ? 'results' : 'overview';
    const submissionOnly=Boolean(job.completion_scope==='submission'||(job.results?.extra as ConfigData)?.submission_only);
    const execution = job.metadata?.execution as Record<string, unknown> | undefined;
    return <>{job.metadata?.submission_phase === 'preparing' && ['PENDING','RUNNING'].includes(job.status) && <Notice>Preparing submission. The complete Slurm graph has not yet been acknowledged.</Notice>}<button className="back-link text-link" onClick={() => onNavigate('/jobs')}><Icon name="back"/>Back to jobs</button>{Boolean(job.metadata?.parent_job_id)&&<button className="back-link text-link" style={{marginLeft:18}} onClick={()=>onNavigate(`/jobs/${String(job.metadata?.parent_job_id)}/overview`)}><Icon name="back"/>Parent workflow</button>}<div className="page-heading job-heading"><div><div className="job-header-title"><h1>{job.job_name || job.job_id}</h1><Badge status={submissionOnly?'SUBMITTED':job.status}/></div><div className="job-meta"><span className="mono">{job.job_id}</span><span className="separator">/</span><span>{String(job.metadata?.source_tool_id||`${job.plugin_section}/${job.tool_name}`)}</span><span className="separator">/</span><span className="flex"><Icon name={job.backend === 'slurm' ? 'server' : 'monitor'}/>{job.backend}</span><span className="separator">/</span><span>{relativeTime(job.created_at)}</span></div></div><div className="heading-tools"><ResumeJobButton job={job} onResumed={()=>setLocalRevision(v=>v+1)}/><Button icon="copy" disabled={working||Boolean(job.metadata?.parent_job_id)} title={job.metadata?.parent_job_id?'Use the parent workflow configuration':undefined} onClick={() => void clone()}>Use configuration</Button>{job.status === 'FAILED' && !job.metadata?.parent_job_id && <Button icon="refresh" kind="primary" disabled={working} onClick={() => void action('restart')}>Retry as new job</Button>}<JobCancelButton job={job} statusCounts={tasks.data?.job_id === jobId ? tasks.data.status_counts : undefined} disabled={working} onClick={() => setConfirm(true)}/><IconButton icon="refresh" label="Reconcile status with backend" disabled={working} onClick={() => void action('refresh-status')}/><DeleteJobButton key={jobId} job={job} disabled={working} onDeleted={() => onNavigate('/jobs')}/></div></div>{(error || resource.error) && <div style={{ marginBottom: 15 }}><Notice tone="error">{error || resource.error}</Notice></div>}<div className="tabs" role="tablist" aria-label="Job views">{['overview', 'results', 'logs', 'configuration', 'files'].map(item => <button key={item} className={current === item ? 'active' : ''} role="tab" aria-selected={current === item} onClick={() => onNavigate(`/jobs/${jobId}/${item}`)}>{item[0].toUpperCase() + item.slice(1)}</button>)}</div>{submissionOnly&&<Notice>Submission is complete. Follow the individual child tasks for calculation status and results.</Notice>}{current === 'results' && job.status === 'COMPLETED' && job.plugin_section === 'structure' && job.tool_name === 'ligandmpnn' && <LigandMPNNResults key={jobId} jobId={jobId}/>}{current === 'results' && <Results onNavigate={onNavigate} key={jobId} job={job} revision={revision + localRevision}/>} {current === 'logs' && <Logs job={job}/>} {current === 'overview' && <div className="overview-detail-grid"><div className="stack">{job.metadata?.job_kind==='pipeline'&&<Notice>This local coordinator monitors the preparation and calculation stages. Each stage uses its reviewed compute settings; open the calculation for scientific results and analysis.</Notice>}{job.metadata?.job_kind==='execution_graph'&&job.status==='PENDING'&&<Notice>{(monitoring.items[jobId]?.children.RUNNING||0)>0?'Workflow tasks are active. The parent’s finalizer remains queued until its dependencies finish.':'The parent finalizer is queued for analysis and result publication after its dependencies. Completed child tasks do not imply whole-workflow completion.'} The parent scheduler state is shown separately.</Notice>}{job.status === 'FAILED' && <Notice tone="error">{String(job.metadata?.execution_error || (job.results?.metrics as ConfigData)?.error || 'Execution failed. Inspect the recorded logs before retrying.')}</Notice>}<section className="panel"><div className="panel-head"><div><h3>{submissionOnly?'Submission complete':job.status === 'COMPLETED' ? 'Calculation complete' : job.status === 'PENDING' ? 'Waiting for execution' : job.status === 'RUNNING' ? 'Calculation in progress' : 'Execution record'}</h3><p>Backend state and committed execution evidence.</p></div><Badge status={submissionOnly?'SUBMITTED':job.status}/></div><div className="panel-body"><ProgressReport item={monitoring.items[jobId]} fallback={job.progress}/>{monitoring.error && <Notice tone="warning">Progress connection interrupted. Last received snapshot retained.</Notice>}<div className="stage-list">{[['Registered', 'Job configuration and identity recorded', job.created_at], ['Started', job.started_at ? 'Worker execution started' : 'Waiting for a worker', job.started_at], ['Finished', job.finished_at ? 'Execution reached a terminal state' : 'Scientific work and publication pending', job.finished_at]].map(([title, description, time]) => <div className={`stage-row ${time ? 'done' : ''}`} key={String(title)}><span className="stage-dot"><Icon name={time ? 'check' : 'clock'}/></span><div className="stage-copy"><strong>{title}</strong><p>{description}</p></div><span className="stage-time">{time ? new Date(String(time)).toLocaleString() : '—'}</span></div>)}</div></div><div className="panel-foot"><span>Stage progress and task outcomes are distinct from whole-job completion.</span></div></section>{tasks.data?.items.length ? <section className="panel"><div className="panel-head"><h3>Execution tasks</h3><span className="tag">{tasks.data.total} child jobs</span></div><div className="table-scroll"><table className="data-table"><thead><tr><th>Task</th><th>Status</th><th>Elapsed</th><th>Live stage</th></tr></thead><tbody>{tasks.data.items.map(child => <tr key={child.job_id}><td><button className="text-link" onClick={() => onNavigate(`/jobs/${child.job_id}/overview`)}>{child.job_name || child.job_id}</button></td><td><Badge status={child.status}/></td><td>{elapsed(child.started_at, child.finished_at)}</td><td style={{minWidth:250}}><ProgressReport compact item={childMonitoring.items[child.job_id]}/></td></tr>)}</tbody></table></div><div className="table-pagination"><span>Tasks {taskPage*50+1}–{taskPage*50+tasks.data.items.length} of {tasks.data.total}</span><div className="flex"><Button kind="sm" disabled={taskPage===0} onClick={()=>setTaskPage(p=>p-1)}>Previous</Button><Button kind="sm" disabled={(taskPage+1)*50>=tasks.data.total} onClick={()=>setTaskPage(p=>p+1)}>Next</Button></div></div></section> : null}</div><aside className="panel"><div className="panel-head"><h3>Execution details</h3></div><div className="panel-body"><dl className="definition-list"><dt>Backend</dt><dd>{job.backend}</dd><dt>Scheduler ID</dt><dd>{String(job.metadata?.slurm_job_id || '—')}</dd><dt>Elapsed</dt><dd>{elapsed(job.started_at, job.finished_at)}</dd><dt>Run directory</dt><dd className="artifact-path">{job.run_directory || '—'}</dd><dt>Attempt</dt><dd>{String(execution?.attempt_id || job.metadata?.execution_attempt || '—')}</dd></dl></div></aside></div>}{current === 'configuration' && <section className="panel"><div className="panel-head"><div><h3>Recorded configuration</h3><p>Immutable settings associated with this run.</p></div><Button kind="sm" icon="download" disabled={!recorded.data} onClick={() => downloadFile(`${jobId}.yaml`, configYaml(recorded.data!.config), 'text/yaml')}>Export YAML</Button></div><div className="panel-body">{recorded.error ? <Notice tone="error">{recorded.error}</Notice> : <pre className="code">{recorded.data ? configYaml(recorded.data.config) : 'Loading recorded configuration…'}</pre>}</div></section>}{current === 'files' && <section className="panel"><div className="panel-head"><h3>Published files and execution evidence</h3><span className="tag">{job.artifacts.length} artifacts</span></div><div className="table-scroll"><table className="data-table"><thead><tr><th>File</th><th>Type</th><th>Size</th><th></th></tr></thead><tbody>{job.artifacts.map(artifact => <tr key={artifact.artifact_id}><td className="mono">{artifact.label}</td><td className="muted small">{artifact.mime_type}</td><td className="muted">{Math.ceil(artifact.size_bytes / 1024)} KB</td><td><button className="text-link" onClick={() => void downloadArtifact(artifact.download_url, artifact.label.split('/').pop() || 'artifact').catch(e => setError(e.message))}>Download <Icon name="download"/></button></td></tr>)}</tbody></table></div>{!job.artifacts.length && <div className="panel-body muted">No files have been published yet.</div>}</section>}{confirm && <Modal title={!['PENDING','RUNNING'].includes(job.status)?'Cancel remaining child tasks?':'Cancel this job?'} onClose={() => setConfirm(false)} actions={<><Button onClick={() => setConfirm(false)}>Keep running</Button><Button kind="danger" disabled={working} onClick={() => void action('cancel')}>{!['PENDING','RUNNING'].includes(job.status)?'Cancel child tasks':'Cancel job and tasks'}</Button></>}><p>Cancel {job.job_name || job.job_id} and its active child tasks? Existing artifacts and failed-attempt evidence remain available.</p>{error && <Notice tone="error">{error}</Notice>}</Modal>}</>;
}
