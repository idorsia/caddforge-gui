import React, { useEffect, useId, useRef, useState } from 'react';
import { authHeaders, downloadArtifact, withBase } from '../lib/api';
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
/** Fetch visible thumbnails through the authenticated artifact interface. */
function Depiction({url}: {url:string}) {
    const ref = useRef<SVGImageElement>(null);
    const [src,setSrc] = useState('');
    useEffect(() => {
        const control = new AbortController();
        let objectUrl = '';
        setSrc('');
        const load = async () => {
            try {
                const response = await fetch(withBase(url), {headers:authHeaders(),signal:control.signal});
                if (!response.ok) return;
                const blob = await response.blob();
                if (control.signal.aborted) return;
                objectUrl = URL.createObjectURL(blob);
                setSrc(objectUrl);
            } catch {
                // The ligand label remains available if the thumbnail cannot be loaded.
            }
        };
        const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
            if (entries.some(entry=>entry.isIntersecting)) {
                observer?.disconnect();
                void load();
            }
        });
        if (observer && ref.current) observer.observe(ref.current);
        else void load();
        return () => {
            observer?.disconnect();
            control.abort();
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    },[url]);
    return <image ref={ref} href={src || undefined} x={-54} y={-41} width={108} height={67}/>;
}

function activate(event:React.KeyboardEvent, action:()=>void) {
    if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        action();
    }
}

/** Render a committed result topology without deriving scientific values in the browser. */
export function NetworkResults({network, openDiagnostics}: {
    network: NonNullable<Analysis['network']>;
    openDiagnostics?: (group: string) => void;
}) {
    const [selected, setSelected] = useState(''), [zoom, setZoom] = useState(1);
    const [expanded,setExpanded] = useState(false), [native,setNative] = useState(false);
    const host = useRef<HTMLElement>(null);
    const id = useId();
    useEffect(() => {
        const update = () => setNative(document.fullscreenElement === host.current);
        document.addEventListener('fullscreenchange',update);
        return () => document.removeEventListener('fullscreenchange',update);
    },[]);
    const nodes = network.nodes;
    const columns = Math.max(2, Math.ceil(Math.sqrt(nodes.length)));
    const width = Math.max(650, columns * 174);
    const height = Math.max(400, Math.ceil(nodes.length / columns) * 124);
    const positions = new Map(nodes.map((node,i)=>[node.id,{x:86+(i%columns)*174,y:65+Math.floor(i/columns)*124}]));
    const labels = new Map(nodes.map(node=>[node.id,node.label || node.id]));
    const edge = network.edges.find(item=>item.id===selected);
    const node = nodes.find(item=>item.id===selected);
    const measured = network.edges.flatMap(item=>item.uncertainty != null ? [item.uncertainty] : []);
    const top = Math.max(1, ...measured);
    const toggle = async () => {
        try {
            if (document.fullscreenElement === host.current) await document.exitFullscreen();
            else if (document.fullscreenEnabled && host.current?.requestFullscreen) await host.current.requestFullscreen();
            else setExpanded(true);
        } catch {
            setExpanded(true);
        }
    };
    const drawing = (suffix:string) => <div className="network-result-layout">
        <div className="network-result-canvas"><svg aria-label="Recorded transformation network" role="group"
            viewBox={`0 0 ${width} ${height}`} style={{width:`${zoom * 100}%`,minWidth:500}}>
            <defs><marker id={id + suffix} viewBox="0 0 10 10" refX={9} refY={5} markerWidth={5} markerHeight={5} orient="auto">
                <path d="M0 0L10 5 0 10Z" fill="context-stroke"/>
            </marker></defs>
            {network.edges.map(item => {
                const a = positions.get(item.source), b = positions.get(item.target);
                if (!a || !b) return null;
                const dx=b.x-a.x, dy=b.y-a.y;
                const distance = Math.min(Math.abs(67/dx),Math.abs(48/dy));
                const points = {x1:a.x+dx*distance,y1:a.y+dy*distance,x2:b.x-dx*distance,y2:b.y-dy*distance};
                const title = `${labels.get(item.source)} → ${labels.get(item.target)}`;
                const color = network.edge_uncertainty
                    ? (item.uncertainty == null ? 'var(--muted)' : `hsl(${155 - 143 * item.uncertainty/top} 62% 39%)`)
                    : item.quality === 'Review' ? '#d97706' : item.quality === 'Incomplete' ? '#dc5656' : 'var(--muted)';
                const midX=(points.x1+points.x2)/2, midY=(points.y1+points.y2)/2;
                return <g key={item.id} tabIndex={0} role="button" aria-label={`Inspect ${title}`}
                    onClick={()=>setSelected(item.id)} onKeyDown={event=>activate(event,()=>setSelected(item.id))}>
                    <title>{title}</title>
                    <line {...points} stroke={color} strokeWidth={selected===item.id?4:2}
                        strokeDasharray={network.edge_uncertainty && item.uncertainty==null ? '5 4' : undefined}
                        markerEnd={network.directed ? `url(#${id + suffix})` : undefined}/>
                    <line {...points} stroke="transparent" strokeWidth={16}/>
                    {selected===item.id && item.result_label && <text className="network-edge-result" x={midX} y={midY-7} textAnchor="middle">{item.result_label}</text>}
                </g>;
            })}
            {nodes.map(item=>{
                const point = positions.get(item.id)!;
                const label = labels.get(item.id)!;
                return <g key={item.id} transform={`translate(${point.x},${point.y})`} tabIndex={0} role="button"
                    aria-label={`Inspect ligand ${label}`} onClick={()=>setSelected(item.id)}
                    onKeyDown={event=>activate(event,()=>setSelected(item.id))}>
                    <rect x={-65} y={-45} width={130} height={90} rx={9} fill="var(--panel)"
                        stroke={selected===item.id || item.reference ? 'var(--accent)' : 'var(--line)'} strokeWidth={selected===item.id?3:2}/>
                    {item.depiction_url && <Depiction url={item.depiction_url}/>}
                    <text textAnchor="middle" fill="var(--ink)" fontSize={11} y={item.depiction_url?37:3}>
                        {label.length>17 ? label.slice(0,15)+'…' : label}{item.reference?' · Ref':''}
                    </text><title>{label}</title>
                </g>;
            })}
        </svg></div>
        <aside className="network-result-inspector">
            <h4>{edge ? 'Transformation' : node ? 'Ligand' : 'Inspect the network'}</h4>
            {edge ? <dl className="definition-list">
                <dt>Source</dt><dd>{labels.get(edge.source)}</dd><dt>Target</dt><dd>{labels.get(edge.target)}</dd>
                {edge.result_label && <><dt>Free energy</dt><dd>{edge.result_label}</dd></>}
                {edge.result_status && <><dt>Calculation</dt><dd>{edge.result_status}</dd></>}
                {network.edge_uncertainty && <><dt>{network.edge_uncertainty}</dt><dd>{edge.uncertainty == null ? 'Unavailable' : `${edge.uncertainty.toFixed(3)} kcal/mol`}</dd></>}
                {Object.entries(edge.scores || {}).map(([key,value])=><React.Fragment key={key}><dt>{key}</dt><dd>{value==null?'Unavailable':String(value)}</dd></React.Fragment>)}
            </dl> : node ? <dl className="definition-list">
                <dt>Ligand</dt><dd>{labels.get(node.id)}{node.reference?' (reference)':''}</dd>
                <dt>Charge</dt><dd>{node.charge}</dd>
                {node.experimental_dg!=null && <><dt>Experimental energy</dt><dd>{node.experimental_dg.toFixed(3)} kcal/mol</dd></>}
                <dt>SMILES</dt><dd className="mono">{node.smiles}</dd>
            </dl> : <p className="muted small">Select a ligand or transformation to inspect it.</p>}
            {edge?.diagnostic_group && openDiagnostics && <Button onClick={()=>{
                if (document.fullscreenElement === host.current) void document.exitFullscreen();
                setExpanded(false);
                openDiagnostics(edge.diagnostic_group!);
            }}>Open repeat diagnostics</Button>}
        </aside>
    </div>;
    const zoomControls = <><Button kind="sm" aria-label="Zoom out" onClick={()=>setZoom(z=>Math.max(.5,z-.25))}>−</Button>
        <Button kind="sm" onClick={()=>setZoom(1)}>Fit</Button>
        <Button kind="sm" aria-label="Zoom in" onClick={()=>setZoom(z=>Math.min(4,z+.25))}>+</Button></>;
    return <section className="panel network-results" ref={host}>
        <div className="panel-head"><div><h3>Transformation network</h3><p>{nodes.length} ligands · {network.edges.length} transformations</p></div>
            <div className="flex">{zoomControls}<Button kind="sm" onClick={()=>void toggle()}>{native?'Exit full screen':'Full screen'}</Button></div></div>
        {network.edge_uncertainty && <div className="network-legend">{network.edge_uncertainty}
            {measured.length ? <> · 0 <span className="network-uncertainty-scale"/> {top.toPrecision(3)} kcal/mol</> : null}
            <span className="network-unknown-spread"/> Unavailable</div>}
        {!expanded && drawing('inline')}
        {expanded && <Modal title="Transformation network" className="plot-modal" onClose={()=>setExpanded(false)}
            actions={<>{zoomControls}<Button onClick={()=>setExpanded(false)}>Close</Button></>}>{drawing('expanded')}</Modal>}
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
