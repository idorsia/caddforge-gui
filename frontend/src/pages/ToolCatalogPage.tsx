import React, { useId, useState } from 'react';
import type { ToolCard } from '../lib/types';
import { Button, Empty, Heading, Notice, ToolMark } from '../components/WorkbenchUI';
import { loadDraft } from './JobBuilderPage';
import { Icon } from '../components/Icon';

type Group = {
    categories: string[];
    category: string;
    summary?: string;
    select: (category: string) => void;
};

function CatalogTabs({ group, id, title }: { group: Group; id: string; title?: string }) {
    function move(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
        const count = group.categories.length;
        const next = { ArrowRight: (index + 1) % count, ArrowLeft: (index + count - 1) % count,
            Home: 0, End: count - 1 }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        group.select(group.categories[next]);
        document.getElementById(`${id}-tab-${next}`)?.focus();
    }
    return <div className="tabs catalog-tabs" role="tablist" aria-label={`${title} tools`}>
        {group.categories.map((name, i) => {
            const selected = name === group.category;
            return <button type="button" key={name} role="tab" id={`${id}-tab-${i}`}
                className={selected ? 'active' : ''} aria-selected={selected}
                aria-controls={`${id}-panel-${i}`} tabIndex={selected ? 0 : -1}
                onKeyDown={event => move(event, i)} onClick={() => group.select(name)}>{name}</button>;
        })}
    </div>;
}

function ToolGrid({ tools, grouped, onNavigate }: {
    tools: ToolCard[];
    grouped: boolean;
    onNavigate: (path: string) => void;
}) {
    return <div className="tool-grid">
        {tools.map(t => <section className="panel tool-card" key={t.tool_id} aria-label={t.title}>
            <div>
                <div className={grouped ? 'catalog-title' : 'between'}>
                    <ToolMark icon={t.icon} color={t.category === 'Free energy' ? 'purple' : t.category === 'Molecular dynamics' ? 'blue' : ''}/>
                    {grouped ? <h2>{t.title}</h2> : <span className="tag">{t.category}</span>}
                </div>
                {!grouped && <h2>{t.title}</h2>}
                <p>{t.description}</p>
            </div>
            <div className="tool-card-bottom">
                {!grouped && <span className="pill">Shared job setup</span>}
                <Button kind="quiet" icon="arrow" onClick={() => onNavigate(`/new/${t.tool_id}/inputs`)}>
                    {loadDraft(t.tool_id) ? 'Continue draft' : 'Configure'}
                </Button>
            </div>
        </section>)}
    </div>;
}

export function ToolCatalogPage({ tools, title, group, secondary, error, onNavigate }: {
    tools: ToolCard[];
    title?: string;
    group?: Group;
    secondary?: Set<string>;
    error?: string | null;
    onNavigate: (path: string) => void;
}) {
    const id = useId();
    const [query, setQuery] = useState(''), [filter, setFilter] = useState('All tools');
    const category = group?.category ?? filter;
    const search = query.trim().toLowerCase();
    const matches = tools.filter(t => `${t.title} ${t.description} ${t.tool_id}`.toLowerCase().includes(search));
    const visible = matches.filter(t => category === 'All tools' || t.category === category);
    const primary: ToolCard[] = [], more: ToolCard[] = [];
    for (const tool of visible) {
        (search || !secondary?.has(tool.tool_id) ? primary : more).push(tool);
    }
    const drafts = more.filter(t => loadDraft(t.tool_id)).length;
    const grid = (items: ToolCard[]) => <ToolGrid tools={items} grouped={!!group} onNavigate={onNavigate}/>;
    const results = <>
        {visible.length > 0 && grid(primary.length ? primary : visible)}
        {primary.length > 0 && more.length > 0 && <details className="catalog-more" key={category}>
            <summary><Icon name="chevron"/>More tools ({more.length})
                {drafts > 0 && <span className="pill">{drafts} saved {drafts === 1 ? 'draft' : 'drafts'}</span>}
            </summary>
            {grid(more)}
        </details>}
        {!visible.length && !error && <Empty title="No matching tools">
            {tools.length ? 'Try another category or search.' : 'Install a plugin GUI extension to see its tools.'}
        </Empty>}
    </>;
    return <>
        <Heading title={title ?? 'Choose a tool'} subtitle={group?.summary ?? (title
            ? 'Choose a tool to start a job or continue a saved draft.'
            : 'A common setup experience, tailored to the science.')}/>
        {error && <Notice tone="error">{error}</Notice>}
        <div className="toolbar">
            <div className="searchbox">
                <Icon name="search"/>
                <input type="search" aria-label="Search tools" placeholder="Search tools or methods…"
                    value={query} onChange={e => setQuery(e.target.value)}/>
            </div>
            <span className="spacer"/>
            {search && group?.categories.filter(name => name !== category && matches.some(t => t.category === name))
                .map(name => <button key={name} className="text-link" onClick={() => group.select(name)}>
                    See matches in {name}
                </button>)}
            <span className="small muted" role="status">{visible.length} available {visible.length === 1 ? 'tool' : 'tools'}</span>
        </div>
        {group ? <>
            <CatalogTabs group={group} id={id} title={title}/>
            {group.categories.map((name, i) =>
                <div className="catalog-panel" role="tabpanel" tabIndex={0} key={name} id={`${id}-panel-${i}`}
                    aria-labelledby={`${id}-tab-${i}`} hidden={category !== name}>
                    {category === name && results}
                </div>)}
        </> : <>
            <div className="filter-chips" style={{ marginBottom: 23 }}>
                {['All tools', ...new Set(tools.map(t => t.category))].map(c =>
                    <button key={c} className={`filter-chip ${filter === c ? 'active' : ''}`}
                        aria-pressed={filter === c} onClick={() => setFilter(c)}>{c}</button>)}
            </div>
            {results}
        </>}
    </>;
}
