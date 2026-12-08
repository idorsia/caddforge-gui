import React, { useEffect, useRef, useState } from 'react';
import { authHeaders, downloadArtifact, withBase } from '../lib/api';
import { createPortal } from 'react-dom';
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
type ResultNetwork = NonNullable<Analysis['network']>;

export function resultCanvasGraph(network: ResultNetwork) {
    const maxSpread = Math.max(1, ...network.edges.map(edge => edge.uncertainty ?? 0));
    return {
        nodes: network.nodes.map(node => ({
            ligand_id: node.id, display_name: node.label || node.id, formal_charge: node.charge,
            depiction_url: node.depiction_url, reference: node.reference,
            layout_x: node.layout_x, layout_y: node.layout_y,
        })),
        edges: network.edges.map(edge => ({
            edge_id: edge.id, source_id: edge.source, target_id: edge.target,
            result_label: edge.result_label,
            color: network.edge_uncertainty
                ? edge.uncertainty == null ? 'var(--muted)' : `hsl(${155 - 143 * edge.uncertainty / maxSpread} 62% 39%)`
                : edge.quality === 'Review' ? '#d97706' : edge.quality === 'Incomplete' ? '#dc5656' : 'var(--muted)',
            dashed: Boolean(network.edge_uncertainty && edge.uncertainty == null),
        })),
    };
}

type ResultCanvas = {
    root: HTMLElement;
    updateView: (graph: ReturnType<typeof resultCanvasGraph>, directed: boolean) => void;
    exitFullscreen: () => void;
    dispose: () => void;
};

/** Scientific values and asset identities come from the committed result. */
export function NetworkResults({network, openDiagnostics}: {
    network: ResultNetwork;
    openDiagnostics?: (group: string) => void;
}) {
    const [selected, select] = useState<{node?: string; edge?: string}>({});
    const [error, setError] = useState('');
    const host = useRef<HTMLElement>(null);
    const canvasHost = useRef<HTMLDivElement>(null);
    const [inspector, setInspector] = useState<HTMLElement | null>(null);
    const canvas = useRef<ResultCanvas | null>(null);
    const current = useRef(network);
    current.current = network;
    useEffect(() => {
        const abort = new AbortController();
        const urls = new Map<string, Promise<string>>();
        const objectUrls = new Set<string>();
        const loadDepiction = (path: string) => {
            const existing = urls.get(path);
            if (existing) return existing;
            const pending = fetch(withBase(path), {headers: authHeaders(), signal: abort.signal})
                .then(async response => {
                    if (!response.ok) return '';
                    const blob = await response.blob();
                    if (abort.signal.aborted) return '';
                    const url = URL.createObjectURL(blob);
                    objectUrls.add(url);
                    return url;
                });
            urls.set(path, pending);
            return pending;
        };
        const moduleUrl = withBase('/static/assets/network-canvas.js');
        void import(/* @vite-ignore */ moduleUrl).then(({buildNetworkCanvas}) => {
            if (abort.signal.aborted || !canvasHost.current) return;
            const details = document.createElement('div');
            setInspector(details);
            const instance: ResultCanvas = buildNetworkCanvas({
                hostManaged: true, viewOnly: true, fullscreenTarget: host.current, inspect: details,
                label: 'Recorded transformation network', loadDepiction,
                onSelect: (nodes: string[], edge?: string) => select({node: nodes[0], edge}),
            });
            canvas.current = instance;
            canvasHost.current.append(instance.root);
            instance.updateView(resultCanvasGraph(current.current), !!current.current.directed);
        }).catch(error => {if (!abort.signal.aborted) setError(error.message);});
        return () => {
            abort.abort();
            canvas.current?.dispose();
            canvas.current = null;
            objectUrls.forEach(url => URL.revokeObjectURL(url));
        };
    }, []);
    useEffect(() => {
        canvas.current?.updateView(resultCanvasGraph(network), !!network.directed);
    }, [network]);

    const labels = new Map(network.nodes.map(node => [node.id, node.label || node.id]));
    const edge = network.edges.find(item => item.id === selected.edge);
    const node = network.nodes.find(item => item.id === selected.node);
    const measured = network.edges.flatMap(item => item.uncertainty != null ? [item.uncertainty] : []);
    const top = Math.max(1, ...measured);
    return <section className="panel network-results" ref={host}>
        <div className="panel-head"><div><h3>Transformation network</h3><p>{network.nodes.length} ligands · {network.edges.length} transformations</p></div></div>
        {network.edge_uncertainty && <div className="network-legend">{network.edge_uncertainty}
            {measured.length ? <> · 0 <span className="network-uncertainty-scale"/> {top.toPrecision(3)} kcal/mol</> : null}
            <span className="network-unknown-spread"/> Unavailable</div>}
        {error && <Notice tone="error">{error}</Notice>}
        <div className="rbfe-network-work-area network-results-work-area" ref={canvasHost}/>
        {inspector && createPortal(<aside className="network-result-inspector">
            <h4>{edge ? 'Transformation' : node ? 'Ligand' : 'Inspect the network'}</h4>
            {edge ? <dl className="definition-list">
                <dt>Source</dt><dd>{labels.get(edge.source)}</dd><dt>Target</dt><dd>{labels.get(edge.target)}</dd>
                {edge.result_label && <><dt>Free energy</dt><dd>{edge.result_label}</dd></>}
                {edge.result_status && <><dt>Calculation</dt><dd>{edge.result_status}</dd></>}
                {network.edge_uncertainty && <><dt>{network.edge_uncertainty}</dt><dd>{edge.uncertainty == null ? 'Unavailable' : `${edge.uncertainty.toFixed(3)} kcal/mol`}</dd></>}
                {Object.entries(edge.scores || {}).map(([key,value]) => <React.Fragment key={key}><dt>{key}</dt><dd>{value == null ? 'Unavailable' : String(value)}</dd></React.Fragment>)}
            </dl> : node ? <dl className="definition-list">
                <dt>Ligand</dt><dd>{labels.get(node.id)}{node.reference ? ' (reference)' : ''}</dd>
                <dt>Charge</dt><dd>{node.charge}</dd>
                {node.experimental_dg != null && <><dt>Experimental energy</dt><dd>{node.experimental_dg.toFixed(3)} kcal/mol</dd></>}
                <dt>SMILES</dt><dd className="mono">{node.smiles}</dd>
            </dl> : <p className="muted small">Select a ligand or transformation to inspect it.</p>}
            {edge?.diagnostic_group && openDiagnostics && <Button onClick={() => {
                canvas.current?.exitFullscreen();
                openDiagnostics(edge.diagnostic_group!);
            }}>Open repeat diagnostics</Button>}
        </aside>, inspector)}
    </section>;
}

/** Report paired observations on the same physical scale and retain keyboard inspection. */
export function ComparisonResults({comparison}: {comparison:NonNullable<Analysis['comparison']>}) {
    const [selected,setSelected] = useState<number|null>(null), [error,setError] = useState('');
    const [expanded,setExpanded] = useState(false);
    const {points,label,csv} = comparison;
    const values = points.flatMap(p=>[p.x,p.y-(p.error ?? 0),p.y+(p.error ?? 0)]);
    const minimum = Math.min(...values), maximum = Math.max(...values);
    const margin = Math.max(.1,(maximum-minimum)*.08);
    const low=minimum-margin, high=maximum+margin;
    const position = (value:number) => (value-low)/(high-low)*300;
    const point = selected == null ? null : points[selected];
    const graph = <div className="comparison-plot" role="group" tabIndex={0} aria-label={`Inspect ${label} comparison with arrow keys`}
        onKeyDown={event=>{
            if (event.key==='Home' || event.key==='End') {
                event.preventDefault();
                setSelected(event.key==='Home'?0:points.length-1);
            } else if (event.key==='ArrowRight' || event.key==='ArrowLeft') {
                event.preventDefault();
                setSelected(previous=>Math.max(0,Math.min(points.length-1,(previous ?? (event.key==='ArrowRight'?-1:1))+(event.key==='ArrowRight'?1:-1))));
            }
        }}>
        <svg viewBox="0 0 440 388" role="img" aria-label={`Experimental versus computed ${label}`}>
            <path d="M76 27V327H376" fill="none" stroke="currentColor" opacity=".35"/>
            <path d="M76 327L376 27" fill="none" stroke="currentColor" strokeDasharray="5 5" opacity=".35"/>
            {[0,.25,.5,.75,1].map(fraction=><g key={fraction} fill="currentColor" fontSize={11}>
                <text x={76+300*fraction} y={345} textAnchor="middle">{(low+(high-low)*fraction).toFixed(1)}</text>
                <text x={66} y={331-300*fraction} textAnchor="end">{(low+(high-low)*fraction).toFixed(1)}</text>
            </g>)}
            <text x="226" y="375" fill="currentColor" textAnchor="middle">Experimental (kcal/mol)</text>
            <text transform="translate(23 177) rotate(-90)" fill="currentColor" textAnchor="middle">Computed (kcal/mol)</text>
            {points.map((item,i)=>{
                const x=76+position(item.x), y=327-position(item.y);
                const bar=item.error==null ? null : position(item.y+item.error)-position(item.y);
                const color=item.reference?'var(--muted)':'var(--accent)';
                return <g className="comparison-point" key={i} onPointerEnter={()=>setSelected(i)} onClick={()=>setSelected(i)}>
                    <title>{item.label}</title>
                    {bar!=null && <path d={`M${x} ${y-bar}V${y+bar}`} stroke={color} opacity=".55"/>}
                    <circle cx={x} cy={y} r={selected===i?6:4.5} stroke={color} strokeWidth={2}
                        fill={item.reference?'var(--panel)':color}/>
                    <circle cx={x} cy={y} r={10} fill="transparent"/>
                </g>;
            })}
        </svg>
        <p className="small" role="status">{point ? `${point.label}${point.reference?' (reference)':''} · Experimental ${point.x.toFixed(3)} · Computed ${point.y.toFixed(3)} kcal/mol` : 'Inspect a point for its ligand and values. The open marker is the reference.'}</p>
    </div>;
    return <section className="panel comparison-result"><div className="panel-head"><h3>{label}</h3><div className="flex">
        <Button kind="sm" onClick={()=>void downloadArtifact(csv,'affinity-comparison.csv').catch(e=>setError(e.message))}>CSV</Button>
        <Button kind="sm" onClick={()=>setExpanded(true)}>Expand plot</Button></div></div>
        {error && <Notice tone="error">{error}</Notice>}{graph}
        {expanded && <Modal title={label} className="plot-modal" onClose={()=>setExpanded(false)}
            actions={<Button onClick={()=>setExpanded(false)}>Close</Button>}>{graph}</Modal>}
    </section>;
}
