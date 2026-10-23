import {useJobProgress} from '../lib/progress';
import {ProgressReport} from '../components/ProgressReport';
import React, { useEffect, useState } from 'react';
import { apiPost, JobSummary, withBase } from '../lib/api';
import { useResource } from '../lib/hooks';
import type { ToolCard } from '../lib/types';
import { Badge, Button, Empty, Heading, IconButton, Notice, relativeTime, elapsed, ToolMark } from '../components/WorkbenchUI';
import { Icon } from '../components/Icon';
export function JobsWorkbench({ onNavigate, revision }: {
    onNavigate: (path: string) => void;
    revision: number;
}) {
    const initial = () => new URLSearchParams(location.search || sessionStorage.getItem(`caddforge:jobs-query:${withBase('/')}`) || ''), [search, setSearch] = useState(initial().get('search') || ''), [status, setStatus] = useState(initial().get('status') || ''), [backend, setBackend] = useState(initial().get('backend') || ''), [sort, setSort] = useState(initial().get('sort') || 'newest'), [offset, setOffset] = useState(Number(initial().get('offset')) || 0), [tool, setTool] = useState(initial().get('tool') || ''), [local, setLocal] = useState(0), [error, setError] = useState('');
    const tools = useResource<{
        items: ToolCard[];
    }>('/api/v1/gui/tools');
    const params = new URLSearchParams({ limit: '50', offset: String(offset), sort });
    if (search)
        params.set('search', search);
    if (status)
        params.set('status', status);
    if (backend)
        params.set('backend', backend);
    if (tool)
        params.set('tool', tool);
    const { data, error: loadError, loading } = useResource<{
        items: JobSummary[];
        total: number;
    }>(`/api/v1/jobs?${params}`, revision + local);
    const progress = useJobProgress(data?.items.map(job => job.job_id) || [], revision + local);
    useEffect(() => { history.replaceState({}, '', `${location.pathname}?${params}`); try {
        sessionStorage.setItem(`caddforge:jobs-query:${withBase('/')}`, `?${params}`);
    }
    catch { } }, [params.toString()]);
    const refresh = async () => { try {
        await apiPost('/api/v1/jobs/refresh-status?only_active=true');
        setLocal(n => n + 1);
    }
    catch (e) {
        setError((e as Error).message);
    } };
    return <><Heading title="Jobs" subtitle="Your calculations, from first submission to final result."><Button icon="refresh" disabled={loading} onClick={() => void refresh()}>Refresh status</Button><Button icon="plus" kind="primary" onClick={() => onNavigate('/tools')}>New job</Button></Heading>{(loadError || error) && <Notice tone="error">{error || loadError}</Notice>}<div className="filter-chips" style={{ marginBottom: 17 }}>{[['', 'All jobs'], ['RUNNING', 'Running'], ['PENDING', 'Queued'], ['COMPLETED', 'Completed'], ['FAILED', 'Needs attention']].map(([value, label]) => <button key={value} className={`filter-chip ${status === value ? 'active' : ''}`} onClick={() => { setStatus(value); setOffset(0); }}>{label}</button>)}</div><div className="toolbar"><div className="searchbox"><Icon name="search"/><input type="search" aria-label="Search jobs" placeholder="Search job names, tools, or IDs…" value={search} onChange={e => { setSearch(e.target.value); setOffset(0); }}/></div><select aria-label="Filter jobs by tool" value={tool} onChange={e => { setTool(e.target.value); setOffset(0); }}><option value="">All tools</option>{tools.data?.items.map(t => <option key={t.tool_id} value={t.tool_id}>{t.title}</option>)}</select><select aria-label="Filter jobs by backend" value={backend} onChange={e => { setBackend(e.target.value); setOffset(0); }}><option value="">All backends</option><option value="local">Local</option><option value="slurm">Slurm</option></select><span className="spacer"/><select aria-label="Sort jobs" value={sort} onChange={e => { setSort(e.target.value); setOffset(0); }}><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="name">Name A–Z</option></select></div><section className="panel"><div className="table-scroll"><table className="data-table"><thead><tr><th>Job name</th><th>Tool</th><th>Status</th><th>Compute</th><th>Created</th><th>Elapsed</th></tr></thead><tbody>{data?.items.map(job => <tr key={job.job_id}><td><button className="text-link job-title" onClick={() => onNavigate(`/jobs/${job.job_id}/${job.status === 'COMPLETED' ? 'results' : 'overview'}`)}>{job.job_name || job.job_id}</button><span className="job-sub mono">{job.job_id}</span><ProgressReport compact item={progress.items[job.job_id]}/></td><td>{String(job.metadata?.source_tool_id||job.tool_name)}</td><td><Badge status={job.completion_scope==='submission'?'SUBMITTED':job.status}/></td><td className="muted">{job.backend}</td><td className="muted" title={new Date(job.created_at).toLocaleString()}>{relativeTime(job.created_at)}</td><td className="muted">{elapsed(job.started_at, job.finished_at)}</td></tr>)}</tbody></table></div>{!data?.items.length && <div className="empty-state"><Icon name="jobs"/><h2>{loading ? 'Loading jobs…' : 'No matching jobs'}</h2><p>Change the filters or start a calculation.</p></div>}<div className="table-pagination"><span>{data?.total ? offset + 1 : 0}–{Math.min(offset + (data?.items.length || 0), data?.total || 0)} of {data?.total || 0} jobs</span><div className="flex"><IconButton icon="back" label="Previous page" disabled={offset === 0 || loading} onClick={() => setOffset(v => Math.max(0, v - 50))}/><span>Page {Math.floor(offset / 50) + 1}</span><IconButton icon="arrow" label="Next page" disabled={loading || offset + 50 >= (data?.total || 0)} onClick={() => setOffset(v => v + 50)}/></div></div></section></>;
}
type Dashboard = {
    totals: {
        running_jobs: number;
        pending_jobs: number;
        completed_today: number;
        failed_today: number;
        total_jobs: number;
    };
    active_jobs: JobSummary[];
    recent_jobs: JobSummary[];
    recent_failures: JobSummary[];
};
export function DashboardWorkbench({ onNavigate, revision, tools }: {
    onNavigate: (path: string) => void;
    revision: number;
    tools: ToolCard[];
}) {
    const { data, error } = useResource<Dashboard>('/api/v1/dashboard', revision);
    const progress = useJobProgress(data?.active_jobs.map(job => job.job_id) || [], revision);
    const [drafts, setDrafts] = useState<Array<{
        tool_id: string;
        config: {
            job_name?: string;
        };
        updated_at: string;
    }>>([]);
    useEffect(() => { try {
        const all = [];
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i)!;
            if (key.startsWith(`caddforge:workbench:draft:${withBase('/')}:`))
                all.push(JSON.parse(localStorage.getItem(key)!));
        }
        setDrafts(all.sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 3));
    }
    catch { } }, []);
    if (!data)
        return <Empty title={error ? 'Overview unavailable' : 'Loading overview'}>{error || 'Reading the current job registry…'}</Empty>;
    const recent = data.recent_jobs.filter(j => j.status === 'COMPLETED');
    return <><Heading title="Overview" subtitle={`${new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })} · Your calculations and recent results.`}><Button icon="plus" kind="primary" onClick={() => onNavigate('/tools')}>New job</Button></Heading>{error && <Notice tone="warning">{error} Previously loaded data remains available.</Notice>}<div className="stats">{[['Running', data.totals.running_jobs, 'activity', 'Calculations executing'], ['Queued', data.totals.pending_jobs, 'clock', 'Waiting for compute resources'], ['Completed today', data.totals.completed_today, 'circleCheck', 'Results ready to explore'], ['Needs attention', data.totals.failed_today, 'error', 'Failed calculations to review']].map(([label, value, icon, note]) => <div className="panel stat" key={String(label)}><div className="stat-label">{label}<Icon name={String(icon)}/></div><div className="stat-value">{value}</div><div className={`stat-note ${icon === 'error' ? 'attention' : ''}`}>{note}</div></div>)}</div>{data.totals.total_jobs === 0 ? <Empty title="Your workspace is ready"><p>Start a calculation to see its progress and results here.</p><Button icon="plus" kind="primary" onClick={() => onNavigate('/tools')}>New job</Button></Empty> : <div className="overview-grid"><div className="overview-main"><section className="panel"><div className="panel-head"><div><h3>In progress <span className="tag">{data.active_jobs.length}</span></h3><p>Running and queued calculations.</p></div><Button kind="sm quiet" icon="arrow" onClick={() => onNavigate('/jobs')}>All jobs</Button></div><div className="table-scroll"><table className="data-table"><thead><tr><th>Job</th><th>Status</th><th>Compute</th><th>Elapsed</th></tr></thead><tbody>{data.active_jobs.map(j => <tr key={j.job_id}><td><button className="text-link job-title" onClick={() => onNavigate(`/jobs/${j.job_id}/overview`)}>{j.job_name || j.job_id}</button><span className="job-sub">{j.plugin_section}/{j.tool_name}</span><ProgressReport compact item={progress.items[j.job_id]}/></td><td><Badge status={j.completion_scope==='submission'?'SUBMITTED':j.status}/></td><td className="muted">{j.backend}</td><td className="muted">{elapsed(j.started_at, j.finished_at)}</td></tr>)}</tbody></table></div>{!data.active_jobs.length && <div className="panel-body muted small">No active calculations.</div>}</section><section className="panel"><div className="panel-head"><div><h3>Recent results</h3><p>Pick up where you left off.</p></div><Button kind="sm quiet" onClick={() => onNavigate('/jobs?status=COMPLETED')}>View completed</Button></div><table className="data-table"><tbody>{recent.slice(0, 4).map(j => <tr key={j.job_id}><td><button className="text-link job-title" onClick={() => onNavigate(`/jobs/${j.job_id}/results`)}>{j.job_name || j.job_id}</button><span className="job-sub">{j.tool_name}</span></td><td className="muted">{relativeTime(j.finished_at)}</td><td><Button kind="sm quiet" icon="arrow" onClick={() => onNavigate(`/jobs/${j.job_id}/results`)}>Explore</Button></td></tr>)}</tbody></table>{!recent.length && <div className="panel-body muted small">Recent completed results will appear here.</div>}</section>{data.recent_failures.slice(0, 1).map(j => <section className="panel" key={j.job_id}><div className="panel-body between"><div className="flex"><ToolMark icon="error" color="amber"/><div><h4>{j.job_name || j.job_id} needs attention</h4><p className="muted small">Inspect the execution evidence before retrying.</p></div></div><Button kind="sm quiet" icon="arrow" onClick={() => onNavigate(`/jobs/${j.job_id}/overview`)}>Inspect</Button></div></section>)}</div><aside className="overview-aside"><section className="panel"><div className="panel-head"><h3>Start a calculation</h3></div><div className="panel-body compact">{tools.slice(0, 4).map(t => <button className="launch-row launch-button" key={t.tool_id} onClick={() => onNavigate(`/new/${t.tool_id}/inputs`)}><ToolMark icon={t.icon}/><span className="launch-copy"><strong>{t.title}</strong><small>{t.category}</small></span><Icon name="chevron"/></button>)}</div></section><section className="panel"><div className="panel-head"><h3>Continue a draft</h3><span className="tag">{drafts.length}</span></div><div className="panel-body compact">{drafts.map(d => <button key={d.tool_id} className="draft-row draft-button" onClick={() => onNavigate(`/new/${d.tool_id}/inputs`)}><strong>{d.config.job_name || d.tool_id}</strong><small>{d.tool_id} · {relativeTime(d.updated_at)}</small></button>)}{!drafts.length && <p className="muted small">Setup drafts are saved as you work.</p>}</div></section></aside></div>}</>;
}
export function SettingsWorkbench({ onRefresh }: {
    onRefresh: () => void;
}) {
    const [token, setToken] = useState(''), [profiles, setProfiles] = useState<Array<{
        name: string;
        config: Record<string, unknown>;
    }>>(() => { try {
        return JSON.parse(localStorage.getItem('caddforge:compute-profiles') || '[]');
    }
    catch {
        return [];
    } }), [error, setError] = useState('');
    return <><Heading title="Settings" subtitle="Preferences for your personal scientific workspace."/><div className="settings-grid"><div className="stack"><section className="panel"><div className="panel-head"><h3>Compute profiles</h3><p>Shared across every tool.</p></div><div className="panel-body">{profiles.map(p => <div className="profile-card" key={p.name}><div><h4>{p.name}</h4><small className="muted">{String(p.config.backend || 'slurm')} · {String(p.config.slurm_cpus_per_task || 1)} CPUs</small></div><Button kind="sm quiet" icon="trash" onClick={() => { const next = profiles.filter(other => other.name !== p.name); try {
        localStorage.setItem('caddforge:compute-profiles', JSON.stringify(next));
        setProfiles(next);
    }
    catch {
        setError('Unable to update browser storage.');
    } }}>Remove</Button></div>)}{!profiles.length && <p className="muted">Save a compute profile from the Compute step of any job.</p>}</div></section><section className="panel"><div className="panel-head"><h3>Server connection</h3></div><div className="panel-body"><p className="muted small" style={{ marginBottom: 15 }}>If your GUI server requires a token, it is retained only for this browser session.</p><div className="field"><label htmlFor="api-token">API token</label><input id="api-token" type="password" autoComplete="off" value={token} onChange={e => setToken(e.target.value)}/></div><Button kind="primary" style={{ marginTop: 13 }} onClick={() => { try {
        if (token)
            sessionStorage.setItem('caddforge-api-token', token);
        else
            sessionStorage.removeItem('caddforge-api-token');
        setToken('');
        onRefresh();
    }
    catch {
        setError('Session storage is unavailable.');
    } }}>Apply connection settings</Button>{error && <Notice tone="error">{error}</Notice>}</div></section></div><aside className="panel"><div className="panel-head"><h3>Your workspace</h3></div><div className="panel-body"><p className="muted small">The GUI shares recorded jobs, configurations, and results with the CLI. Drafts and saved compute profiles are local browser preferences.</p></div></aside></div></>;
}
