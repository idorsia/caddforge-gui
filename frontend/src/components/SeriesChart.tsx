import React, {useEffect, useId, useMemo, useRef, useState} from 'react';
import {downloadArtifact} from '../lib/api';
import type {TimeSeries} from '../lib/types';
import {clientToSeriesPosition, nearestSeriesPoint, SERIES_BOUNDS, SERIES_COLORS, seriesGeometry, seriesKeyboardIndex, seriesPointDetails, seriesTooltipPosition} from '../lib/series';
import type {SeriesGeometry} from '../lib/series';
import {Button, IconButton, Modal, Notice} from './WorkbenchUI';

/** The selected replica already identifies the source; avoid repeating it on every plot. */
export function seriesPlotTitle(series: TimeSeries): string {
    const prefix = series.group ? `${series.group} · ` : '';
    const title = prefix && series.label.startsWith(prefix)
        ? series.label.slice(prefix.length)
        : series.label.replace(/^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}) · /i, '');
    return title || series.label;
}

const SeriesDrawing = React.memo(function SeriesDrawing({series, geometry}: {series: TimeSeries; geometry: SeriesGeometry}) {
    const {points, paths, minX, maxX, minY, maxY} = geometry;
    const label = (name: string, unit: string) => `${name}${unit ? ` (${unit})` : ''}`;
    return <>
        <path d="M100 30V245H730" fill="none" stroke="currentColor" opacity=".3"/>
        {geometry.bands.map((band,i)=><polygon key={`band-${i}`} points={band.points} fill={band.color} opacity=".16"/>)}
        {paths.map((p, i) => <polyline key={i} points={p.points} fill="none" stroke={p.color} strokeWidth="2"/>)}
        {points.filter((_, i) => points.length < 100 || i % 10 === 0).map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="2" fill={p.color}/>)}
        <g fill="currentColor" fontSize="14">
            <text x="100" y="270">{minX.toPrecision(4)}</text><text x="725" y="270" textAnchor="end">{maxX.toPrecision(4)}</text>
            <text x="90" y="40" textAnchor="end">{maxY.toPrecision(4)}</text><text x="90" y="245" textAnchor="end">{minY.toPrecision(4)}</text>
            <text x="415" y="305" textAnchor="middle">{label(series.x_label, series.x_unit)}</text>
            <text transform="translate(24 140) rotate(-90)" textAnchor="middle">{label(series.y_label, series.y_unit)}</text>
        </g>
    </>;
});

type Inspection = {series: TimeSeries; geometry: SeriesGeometry; index: number; mode: 'pointer' | 'keyboard'};

/** Shared inspection for any XY series, in both card and expanded views. */
export function SeriesPlot({series, onExpand}: {series: TimeSeries; onExpand?: () => void}) {
    const geometry = useMemo(() => seriesGeometry(series.points, series.confidence_interval, series.trace_by_point), [series.points,series.confidence_interval,series.trace_by_point]);
    const [inspection, inspect] = useState<Inspection | null>(null);
    const [placement, place] = useState<{inspection: Inspection; left: number; top: number} | null>(null);
    const host = useRef<HTMLDivElement>(null), svg = useRef<SVGSVGElement>(null), tooltip = useRef<HTMLDivElement>(null);
    const instructions = useId();
    const selection = inspection?.series === series && inspection.geometry === geometry ? inspection : null;
    const point = selection?.geometry.points[selection.index];
    const details = point && geometry ? seriesPointDetails(series, point, !series.trace_names && geometry.multipleSegments) : [];
    const trace = series.trace_by_point?.[selection?.index ?? -1];
    if (trace != null && series.trace_names) details.unshift(series.trace_names[trace]);
    const title = seriesPlotTitle(series);

    useEffect(() => { inspect(null); }, [series, geometry]);
    useEffect(() => {
        if (!selection) { place(null); return; }
        const reposition = () => {
            const matrix = svg.current?.getScreenCTM(), container = host.current?.getBoundingClientRect(), box = tooltip.current?.getBoundingClientRect();
            if (!matrix || !container || !box) return;
            const selected = selection.geometry.points[selection.index];
            const anchor = {x: matrix.a * selected.x + matrix.c * selected.y + matrix.e - container.left,
                y: matrix.b * selected.x + matrix.d * selected.y + matrix.f - container.top};
            const position = seriesTooltipPosition(anchor, container, box);
            place(previous => previous?.inspection === selection && previous.left === position.left && previous.top === position.top
                ? previous : {inspection: selection, ...position});
        };
        reposition();
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(reposition);
        if (host.current) observer?.observe(host.current);
        if (tooltip.current) observer?.observe(tooltip.current);
        window.addEventListener('resize', reposition);
        return () => { observer?.disconnect(); window.removeEventListener('resize', reposition); };
    }, [selection]);

    if (!geometry) return <p className="series-plot-empty muted">No finite samples are available for this plot.</p>;
    const select = (index: number | null, mode: Inspection['mode']) => inspect(previous => index === null ? null
        : previous?.series === series && previous.geometry === geometry && previous.index === index && previous.mode === mode
            ? previous : {series, geometry, index, mode});
    const pointer = (event: React.PointerEvent<SVGSVGElement>) => {
        select(nearestSeriesPoint(geometry, clientToSeriesPosition(event.currentTarget, event.clientX, event.clientY)), 'pointer');
    };
    const label = (name: string, unit: string) => `${name}${unit ? ` (${unit})` : ''}`;
    return <div ref={host} className={`series-plot-interactive${onExpand ? ' series-plot-trigger' : ''}`}
        role="group" aria-roledescription="interactive plot" aria-label={`Inspect ${title} plot`} aria-describedby={instructions} tabIndex={0}
        onBlur={() => inspect(null)} onClick={onExpand} onKeyDown={event => {
            const index = seriesKeyboardIndex(event.key, selection?.index ?? null, geometry.points.length);
            if (index !== null) { event.preventDefault(); event.stopPropagation(); select(index, 'keyboard'); }
            else if (onExpand && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); event.stopPropagation(); onExpand(); }
        }}>
        <span className="series-accessible" id={instructions}>Hover to inspect the nearest displayed sample. Use Left and Right arrow keys to move through samples, Home and End for the first and last.{onExpand ? ' Click, press Enter or Space to open the large view.' : ' Tap the plot to inspect a sample.'} Values describe the sampled preview; full data are available in CSV.</span>
        <svg ref={svg} className="series-plot" viewBox={`0 0 ${SERIES_BOUNDS.width} ${SERIES_BOUNDS.height}`} role="img"
            aria-label={`${title}; ${label(series.x_label, series.x_unit)} versus ${label(series.y_label, series.y_unit)}`}
            onPointerMove={event => { if (event.pointerType !== 'touch') pointer(event); }}
            onPointerDown={event => { if (event.pointerType === 'touch') pointer(event); }}
            onPointerLeave={event => { if (event.pointerType !== 'touch' && selection?.mode === 'pointer') inspect(null); }}
            onPointerCancel={() => inspect(null)}>
            <SeriesDrawing series={series} geometry={geometry}/>
            {point && <g className="series-selection" pointerEvents="none">
                <path d={`M${point.x} ${SERIES_BOUNDS.top}V${SERIES_BOUNDS.bottom}`} stroke="currentColor" opacity=".3" strokeDasharray="4 4"/>
                <circle cx={point.x} cy={point.y} r="5" fill={point.color} stroke="var(--panel)" strokeWidth="2"/>
            </g>}
        </svg>
        {selection && <div ref={tooltip} className="series-tooltip" role="tooltip" aria-hidden="true"
            style={{left: placement?.left ?? 0, top: placement?.top ?? 0, visibility: placement?.inspection === selection ? 'visible' : 'hidden'}}>
            <strong>{title}</strong>{details.map((detail, index) => <span key={index}>{detail}</span>)}
        </div>}
        <span className="series-accessible" role="status" aria-live="polite" aria-atomic="true">{selection?.mode === 'keyboard' ? `${title}. Sample ${selection.index + 1} of ${geometry.points.length}. ${details.join('; ')}` : ''}</span>
        {onExpand && <span className="series-expand-hint">Click to expand</span>}
    </div>;
}

export function ExpandedSeriesChart({series, onClose, onDownload, error}: {
    series: TimeSeries;
    onClose: () => void;
    onDownload: () => void;
    error?: string;
}) {
    const title = seriesPlotTitle(series);
    return <Modal title={title} className="plot-modal" onClose={onClose} actions={<>
        <Button icon="download" onClick={onDownload}>Download full CSV</Button>
        <Button onClick={onClose}>Close</Button>
    </>}>
        {error && <Notice tone="error">{error}</Notice>}
        <SeriesPlot series={series}/>
        <p className="series-plot-note">Hover or tap to inspect values. Focus the plot and use Left/Right or Home/End to inspect samples. Sampled display · Full data in CSV · Segments remain separate.</p>
    </Modal>;
}

export function SeriesChart({series}: {series: TimeSeries}) {
    const [error, setError] = useState(''), [expanded, setExpanded] = useState(false);
    const title = seriesPlotTitle(series);
    const download = () => {
        setError('');
        void downloadArtifact(series.csv, `${series.label}.csv`).catch(e => setError(e.message));
    };
    return <>
        <section className="panel series-chart">
            <div className="panel-head">
                <h3 title={series.label}>{title}</h3>
                <div className="series-chart-actions">
                    <Button kind="sm" icon="download" aria-label={`Download ${title} CSV`} onClick={download}>CSV</Button>
                    <IconButton icon="external" label={`Expand ${title} plot`} aria-haspopup="dialog" onClick={() => setExpanded(true)}/>
                </div>
            </div>
            {error && !expanded && <Notice tone="error">{error}</Notice>}
            <SeriesPlot series={series} onExpand={() => setExpanded(true)}/>
        </section>
        {expanded && <ExpandedSeriesChart series={series} onClose={() => setExpanded(false)} onDownload={download} error={error}/>}
    </>;
}

/** A bounded group selector shared by all tools exposing numeric series. */
function OverlaySeries({traces}: {traces:TimeSeries[]}) {
    const [expanded,setExpanded] = useState(false), [error,setError] = useState('');
    const combined = useMemo(() => {
        const result: TimeSeries = {...traces[0], label:traces[0].overlay || traces[0].label,
            points:[], confidence_interval:[], trace_names:traces.map(trace => trace.label), trace_by_point:[]};
        let offset = 0;
        traces.forEach((trace,index) => {
            let last = offset;
            trace.points.forEach(([x,y,segment],i) => {
                result.points.push([x,y,segment + offset]);
                result.confidence_interval!.push(trace.confidence_interval?.[i] ?? null);
                result.trace_by_point!.push(index);
                last = Math.max(last, segment + offset);
            });
            offset = last + 1;
        });
        return result;
    }, [traces]);
    const legend = <div className="series-overlay-legend">{traces.map((trace,i) =>
        <button className="text-link" key={trace.label} onClick={() => {
            setError('');
            void downloadArtifact(trace.csv, `${trace.label}.csv`).catch(e=>setError(e.message));
        }}><span style={{background:SERIES_COLORS[i%SERIES_COLORS.length]}}/> {trace.label} · CSV</button>)}</div>;
    const plot = <>{legend}{error && <Notice tone="error">{error}</Notice>}<SeriesPlot series={combined} onExpand={expanded ? undefined : ()=>setExpanded(true)}/></>;
    return <section className="panel series-chart"><div className="panel-head"><h3>{combined.label}</h3>
        <Button kind="sm" onClick={()=>setExpanded(true)}>Expand plot</Button></div>
        {plot}{expanded && <Modal title={combined.label} className="plot-modal" onClose={()=>setExpanded(false)} actions={<Button onClick={()=>setExpanded(false)}>Close</Button>}>{legend}<SeriesPlot series={combined}/></Modal>}
    </section>;
}

export function SeriesResults({series}: {series: TimeSeries[]}) {
    const groups = [...new Set(series.map(item => item.group || 'Results'))];
    const [selected, select] = useState(groups[0]);
    const current = groups.includes(selected) ? selected : groups[0];
    const visible = series.filter(item => (item.group || 'Results') === current);
    const overlays = new Map<string,TimeSeries[]>();
    for (const item of visible) if (item.overlay) {
        overlays.set(item.overlay, [...(overlays.get(item.overlay) || []),item]);
    }
    return <div style={{marginBottom: 20}}>{groups.length > 1 && <div className="panel-head"><h3>Analysis plots</h3><select aria-label="Plot group" value={current} onChange={e => select(e.target.value)}>{groups.map(group => <option key={group}>{group}</option>)}</select></div>}<div className="series-grid">{[...overlays].map(([name,traces])=><OverlaySeries key={name} traces={traces}/>)}{visible.filter(item=>!item.overlay).map((item, i) => <SeriesChart key={i} series={item}/>)}</div><p className="series-plot-note muted">Hover to inspect values; click a plot to enlarge it. Focus a plot and use Left/Right or Home/End to inspect samples. Plots show sampled data; download CSV for full data. Segments remain separate.</p></div>;
}
