import React, { useEffect, useState } from 'react';
import { authHeaders, withBase } from '../lib/api';
import type { Analysis } from '../lib/types';
import { Button, Modal, Notice } from './WorkbenchUI';
/** Authenticated image resources are released when the selected job changes. */
export function AnalysisImage({ url, label }: {
    url: string;
    label: string;
}) {
    const [expanded,setExpanded]=useState(false);
    const [source, setSource] = useState(''), [error, setError] = useState('');
    useEffect(() => { const controller = new AbortController(); let objectUrl = ''; setError(''); setSource(''); void fetch(withBase(url), { headers: authHeaders(), signal: controller.signal }).then(async (response) => { if (!response.ok)
        throw new Error(`Plot unavailable (${response.status})`); const blob = await response.blob(); if (controller.signal.aborted)
        return; objectUrl = URL.createObjectURL(blob); setSource(objectUrl); }).catch(error => { if (!controller.signal.aborted)
        setError(error.message); }); return () => { controller.abort(); if (objectUrl)
        URL.revokeObjectURL(objectUrl); }; }, [url]);
    return <><figure className="panel analysis-image"><figcaption>{label}</figcaption>{error ? <Notice tone="error">{error}</Notice> : source ? <button className="text-link" aria-label={`Expand ${label}`} onClick={()=>setExpanded(true)}><img src={source} alt={label}/></button> : <p className="muted">Loading plot…</p>}</figure>{expanded&&source&&<Modal title={label} className="plot-modal" onClose={()=>setExpanded(false)} actions={<Button onClick={()=>setExpanded(false)}>Close</Button>}><img src={source} alt={label} style={{width:'100%',height:'auto'}}/></Modal>}</>;
}
/** Topology is read from the committed network; layout has no scientific meaning. */
export function NetworkResults({ network, openDiagnostics }: {
    network: NonNullable<Analysis['network']>;
    openDiagnostics?: (group: string) => void;
}) {
    const [selected, setSelected] = useState(''), [zoom, setZoom] = useState(1);
    const nodes = network.nodes, columns = Math.max(2, Math.ceil(Math.sqrt(nodes.length))), width = Math.max(650, columns * 150), height = Math.max(400, Math.ceil(nodes.length / columns) * 100);
    const positions = new Map(nodes.map((node, i) => [node.id, { x: 80 + (i % columns) * 150, y: 60 + Math.floor(i / columns) * 100 }]));
    const edge = network.edges.find(e => e.id === selected), node = nodes.find(n => n.id === selected);
    return <section className="panel"><div className="panel-head"><div><h3>Transformation network</h3><p>{nodes.length} ligands · {network.edges.length} transformations · Layout is schematic</p></div><div className="flex"><Button kind="sm" onClick={() => setZoom(z => Math.max(.5, z - .25))}>−</Button><Button kind="sm" onClick={() => setZoom(1)}>Fit</Button><Button kind="sm" onClick={() => setZoom(z => Math.min(3, z + .25))}>+</Button></div></div><div className="network-result-layout"><div className="network-result-canvas"><svg aria-label="Recorded transformation network" role="img" viewBox={`0 0 ${width} ${height}`} style={{ width: `${zoom * 100}%`, minWidth: 500 }}>{network.edges.map(e => { const a = positions.get(e.source), b = positions.get(e.target); return a && b ? <g key={e.id} onClick={() => setSelected(e.id)} onKeyDown={event => { if (event.key === 'Enter')
        setSelected(e.id); }} tabIndex={0} role="button" aria-label={`Inspect transformation ${e.source} to ${e.target}`}><line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={selected === e.id ? 'var(--accent)' : e.quality === 'Review' ? '#d97706' : e.quality === 'Incomplete' ? '#dc5656' : e.quality === 'No flags' ? '#369875' : 'var(--muted)'} strokeWidth={selected === e.id ? 4 : 2}/><line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="transparent" strokeWidth={16}/></g> : null; })}{nodes.map(n => { const p = positions.get(n.id)!; return <g key={n.id} transform={`translate(${p.x},${p.y})`} onClick={() => setSelected(n.id)} onKeyDown={e => { if (e.key === 'Enter')
        setSelected(n.id); }} tabIndex={0} role="button" aria-label={`Inspect ligand ${n.id}`}><rect x={-63} y={-23} width={126} height={46} rx={7} fill="var(--panel)" stroke={selected === n.id ? 'var(--accent)' : 'var(--line)'} strokeWidth={2}/><text textAnchor="middle" fill="var(--ink)" fontSize={11} dy={4}>{(n.label || n.id).length > 18 ? (n.label || n.id).slice(0, 16) + '…' : (n.label || n.id)}</text><title>{n.label || n.id}</title></g>; })}</svg></div><aside className="network-result-inspector"><h4>{edge ? 'Transformation' : node ? 'Ligand' : 'Inspect the network'}</h4>{edge ? <dl className="definition-list"><dt>Source</dt><dd>{nodes.find(n => n.id === edge.source)?.label || edge.source}</dd><dt>Target</dt><dd>{nodes.find(n => n.id === edge.target)?.label || edge.target}</dd><dt>Kind</dt><dd>{edge.kind}</dd>{edge.result_label&&<><dt>Free energy</dt><dd>{edge.result_label}</dd></>}{edge.result_status&&<><dt>Calculation</dt><dd>{edge.result_status}</dd></>}{Object.entries(edge.scores || {}).map(([key, value]) => <React.Fragment key={key}><dt>{key}</dt><dd>{value === null ? 'Unavailable' : String(value)}</dd></React.Fragment>)}</dl> : node ? <dl className="definition-list"><dt>Identity</dt><dd>{node.id}</dd><dt>Charge</dt><dd>{node.charge}</dd><dt>SMILES</dt><dd className="mono">{node.smiles}</dd></dl> : <p className="muted small">Select a ligand or transformation to inspect its recorded identity and scores.</p>}{edge?.diagnostic_group && openDiagnostics && <Button onClick={() => openDiagnostics(edge.diagnostic_group!)}>Open repeat diagnostics</Button>}</aside></div></section>;
}
