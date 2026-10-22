import React, { useState } from 'react';
import type { ToolCard } from '../lib/types';
import { Button, Empty, Heading, Notice, ToolMark } from '../components/WorkbenchUI';
import {loadDraft} from './JobBuilderPage';
import { Icon } from '../components/Icon';
export function ToolCatalogPage({ tools, error, onNavigate }: {
    tools: ToolCard[];
    error?: string | null;
    onNavigate: (path: string) => void;
}) {
    const [query, setQuery] = useState(''), [category, setCategory] = useState('All tools');
    const categories = ['All tools', ...new Set(tools.map(t => t.category))];
    const visible = tools.filter(t => (category === 'All tools' || t.category === category) && `${t.title} ${t.description}`.toLowerCase().includes(query.toLowerCase()));
    return <><Heading title="Choose a tool" subtitle="A common setup experience, tailored to the science."/>{error && <Notice tone="error">{error}</Notice>}<div className="toolbar"><div className="searchbox"><Icon name="search"/><input type="search" aria-label="Search tools" placeholder="Search tools or methods…" value={query} onChange={e => setQuery(e.target.value)}/></div><span className="spacer"/><span className="small muted">{visible.length} available tools</span></div><div className="filter-chips" style={{ marginBottom: 23 }}>{categories.map(c => <button key={c} className={`filter-chip ${category === c ? 'active' : ''}`} onClick={() => setCategory(c)}>{c}</button>)}</div><div className="tool-grid">{visible.map(t => <section className="panel tool-card" key={t.tool_id}><div><div className="between"><ToolMark icon={t.icon} color={t.category === 'Free energy' ? 'purple' : t.category === 'Molecular dynamics' ? 'blue' : ''}/><span className="tag">{t.category}</span></div><h2>{t.title}</h2><p>{t.description}</p></div><div className="tool-card-bottom"><span className="pill">Shared job setup</span><Button kind="quiet" icon="arrow" onClick={() => onNavigate(`/new/${t.tool_id}/inputs`)}>{loadDraft(t.tool_id)?'Continue draft':'Configure'}</Button></div></section>)}</div>{!visible.length && !error && <Empty title="No matching tools">Install a plugin GUI extension, or try another search.</Empty>}</>;
}
