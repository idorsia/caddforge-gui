import React, { useEffect, useState } from 'react';
import { apiGet, apiPost, BASE_PATH, subscribeToJobStatus, subscribeToLogs } from './lib/api';
import { useResource } from './lib/hooks';
import type { ToolCard } from './lib/types';
import { fetchExtensions, ExtensionManifest } from './lib/extensions';
import { Icon } from './components/Icon';
import { Button, IconButton, Modal, Notice } from './components/WorkbenchUI';
import { ToolCatalogPage } from './pages/ToolCatalogPage';
import { JobBuilderPage } from './pages/JobBuilderPage';
import { WorkbenchJobPage } from './pages/WorkbenchJobPage';
import { DashboardWorkbench, JobsWorkbench, SettingsWorkbench } from './pages/WorkbenchPages';
import { ExtensionHost, createLegacyCard } from './pages/LegacyPage';
import { initialTheme } from './lib/theme';
function currentPath() { const path = location.pathname; return BASE_PATH && path.startsWith(BASE_PATH) ? path.slice(BASE_PATH.length) || '/' : path; }
export const App: React.FC = () => {
    const [path, setPath] = useState(currentPath), [revision, setRevision] = useState(0), [online, setOnline] = useState(true), [theme, setTheme] = useState(initialTheme), [help, setHelp] = useState(false), [manifests, setManifests] = useState<ExtensionManifest[]>([]);
    const catalog = useResource<{
        items: ToolCard[];
    }>('/api/v1/gui/tools', revision);
    const tools = catalog.data?.items || [];
    const navigate = (target: string) => { history.pushState({}, '', BASE_PATH + target); setPath(currentPath()); window.scrollTo(0, 0); };
    useEffect(() => { const pop = () => setPath(currentPath()); window.addEventListener('popstate', pop); return () => window.removeEventListener('popstate', pop); }, []);
    useEffect(() => {
        document.documentElement.dataset.theme = theme;
        try {
            localStorage.setItem('caddforge-theme', theme);
        }
        catch { }
    }, [theme]);
    useEffect(() => {
        let active = true;
        void fetchExtensions().then(value => {
            if (active)
                setManifests(value);
        });
        return () => { active = false; };
    }, []);
    useEffect(() => { const source = subscribeToJobStatus(() => setRevision(v => v + 1), setOnline); return () => source.close(); }, []);
    useEffect(() => {
        (window as unknown as {
            CADDForge: unknown;
        }).CADDForge = { apiGet, apiPost, subscribeToJobs: subscribeToJobStatus, subscribeToLogs, ui: { createCard: createLegacyCard } };
    }, []);
    const parts = path.split('/').filter(Boolean), page = parts[0] || 'overview';
    const active = page === 'new' ? 'tools' : page === 'dashboard' ? 'overview' : page;
    const content = page === 'new' ? <JobBuilderPage key={`${parts[1]}/${parts[2]}`} toolId={`${parts[1]}/${parts[2]}`} step={parts[3] || 'inputs'} onNavigate={navigate}/> : page === 'jobs' && parts[1] ? <WorkbenchJobPage key={parts[1]} jobId={parts[1]} tab={parts[2] || ''} revision={revision} onNavigate={navigate}/> : page === 'jobs' ? <JobsWorkbench key={path} revision={revision} onNavigate={navigate}/> : page === 'tools' ? <ToolCatalogPage tools={tools} error={catalog.error} onNavigate={navigate}/> : page === 'settings' ? <SettingsWorkbench onRefresh={() => setRevision(v => v + 1)}/> : page === 'overview' || page === 'dashboard' ? <DashboardWorkbench tools={tools} revision={revision} onNavigate={navigate}/> : tools.some(tool => tool.tool_id.startsWith(page + '/')) ? <ToolCatalogPage tools={tools.filter(tool => tool.tool_id.startsWith(page + '/'))} onNavigate={navigate}/> : <ExtensionHost routePath={path} manifests={manifests}/>;
    return <><a href="#main" className="skip-link">Skip to content</a><aside className="sidebar" aria-label="Main navigation"><button className="brand brand-button" onClick={() => navigate('/overview')} aria-label="CADDForge home"><span className="brand-mark"><svg viewBox="0 0 32 34" fill="none" aria-hidden="true"><path d="m16 2 13 7.5v15L16 32 3 24.5v-15L16 2Z m0 7 7 4v8l-7 4-7-4v-8l7-4Z M3 9.5 9 13m14 8 6 3.5M16 2v7" stroke="currentColor" strokeWidth="1.6"/></svg></span><span>CADDForge</span></button><div className="workspace-label">SCIENTIFIC WORKBENCH</div><Button className="new-job" icon="plus" onClick={() => navigate('/tools')}><span>New job</span></Button><div className="nav-heading">WORKSPACE</div><nav>{[['overview', 'overview', 'Overview'], ['jobs', 'jobs', 'Jobs'], ['tools', 'tools', 'Tools']].map(([target, icon, label]) => <button className={`nav-item nav-button ${active === target ? 'active' : ''}`} key={target} aria-current={active === target ? 'page' : undefined} title={label} onClick={() => navigate('/' + target)}><Icon name={icon}/><span>{label}</span></button>)}</nav><div className="sidebar-rule"/><div className="sidebar-recent"><div className="eyebrow" style={{ color: '#6d8991', fontSize: 9 }}>{tools.length ? 'QUICK START' : 'TOOL WORKSPACES'}</div>{tools.slice(0, 6).map(tool => <button className="text-link legacy-link" key={tool.tool_id} onClick={() => navigate(`/new/${tool.tool_id}/inputs`)}>{tool.title}</button>)}{manifests.filter(m => !tools.some(t => t.tool_id.startsWith(m.plugin_id + '/'))).flatMap(m => m.nav_items).map(item => <button className="text-link legacy-link" key={item.path} onClick={() => navigate(item.path)}>{item.label}</button>)}</div><div className="sidebar-bottom"><button className={`nav-item nav-button ${active === 'settings' ? 'active' : ''}`} title="Settings" onClick={() => navigate('/settings')}><Icon name="settings"/><span>Settings</span></button><button className="nav-item nav-button" title="Help" onClick={() => setHelp(true)}><Icon name="help"/><span>Help & documentation</span></button><div className="server-state"><span className="dot" style={online ? undefined : { background: '#b58c6c' }}/><span>Personal workspace<span style={{ display: 'block', fontSize: 9, color: '#6d8991' }}>{online ? 'Connected to job service' : 'Reconnecting…'}</span></span></div></div></aside><div className="app-content"><header className="topbar"><div className="breadcrumbs"><span>{page === 'new' ? 'Tools' : page === 'jobs' ? 'Jobs' : page[0].toUpperCase() + page.slice(1)}</span>{(page === 'new' || parts[1]) && <><Icon name="chevron"/><strong>{page === 'new' ? tools.find(t => t.tool_id === `${parts[1]}/${parts[2]}`)?.title || parts[2] : parts[1]}</strong></>}</div><div className="top-actions"><span className="small muted optional">Personal workspace</span><span className="top-divider"/><IconButton icon={theme === 'light' ? 'moon' : 'sun'} label="Switch color theme" onClick={() => setTheme(v => v === 'light' ? 'dark' : 'light')}/><IconButton icon="help" label="Help" onClick={() => setHelp(true)}/></div></header><main id="main" className="main" tabIndex={-1}>{!online && <div style={{ marginBottom: 20 }}><Notice tone="warning">Connection interrupted. Loaded data is retained while the job service reconnects.</Notice></div>}{content}</main></div>{help && <Modal title="Working with CADDForge" onClose={() => setHelp(false)}><div className="stack"><p>Start in <strong>Tools</strong>. Every calculation uses the same Inputs, Method, Compute, and Review flow. Specialized editors, such as an FEP network, appear as additional setup steps.</p><p>Follow running work from <strong>Jobs</strong>. Each job keeps its results, logs, recorded configuration, and published files together.</p><p>In molecular results, select a pose to inspect its recorded ligand and receptor. Arrow keys browse table selections; the divider resizes the table and molecular view.</p></div></Modal>}</>;
};
