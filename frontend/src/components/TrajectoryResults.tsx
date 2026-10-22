import React, {useEffect, useRef, useState} from 'react';
import {authHeaders, withBase} from '../lib/api';
import {applyViewerTheme, createMolecularViewer} from '../lib/theme';
import {loadMolstar} from '../lib/molstar';
import {loadTrajectoryPreview, setTrajectoryFrame} from '../lib/molecular';
import type {TrajectoryPreview} from '../lib/types';
import {Button, Notice} from './WorkbenchUI';

export function TrajectoryResults({previews}: {previews: TrajectoryPreview[]}) {
    const [selected, select] = useState(0), [frame, setFrame] = useState(0), [playing, play] = useState(false), [error, setError] = useState(''), [ready, setReady] = useState(false);
    const host = useRef<HTMLDivElement>(null), viewer = useRef<any>(null), model = useRef<any>(null), queue = useRef(Promise.resolve()), generation = useRef(0);
    const preview = previews[Math.min(selected, previews.length - 1)];
    const previewKey = JSON.stringify(preview);
    useEffect(() => {
        const controller = new AbortController(), current = ++generation.current;
        setReady(false); setError(''); play(false); setFrame(0); model.current = null;
        const theme = () => document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
        const resize = new ResizeObserver(() => viewer.current?.plugin.canvas3d?.requestResize?.());
        const colors = new MutationObserver(() => {if (viewer.current) applyViewerTheme(viewer.current.plugin, theme());});
        if (host.current) resize.observe(host.current);
        colors.observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme']});
        queue.current = queue.current.catch(() => {}).then(async () => {
            try {
                const molstar = await loadMolstar();
                if (controller.signal.aborted || current !== generation.current || !host.current) return;
                if (!viewer.current) viewer.current = await createMolecularViewer(molstar, host.current, theme());
                const fetchResource = async (url: string, limit: number) => {
                    const response = await fetch(withBase(url), {headers: authHeaders(), signal: controller.signal});
                    if (!response.ok) throw new Error(`Preview request failed (${response.status})`);
                    if (Number(response.headers.get('Content-Length')) > limit) throw new Error('Preview resource exceeds its budget');
                    const bytes = await response.arrayBuffer();
                    if (bytes.byteLength > limit) throw new Error('Preview resource exceeds its budget');
                    return bytes;
                };
                const [top, coords] = await Promise.all([fetchResource(preview.topology, 32*1024*1024), fetchResource(preview.coordinates, 64*1024*1024)]);
                if (controller.signal.aborted || current !== generation.current) return;
                await viewer.current.plugin.clear();
                model.current = await loadTrajectoryPreview(viewer.current.plugin, molstar, new TextDecoder().decode(top), new Uint8Array(coords), preview.atom_count, preview.frames.length);
                if (controller.signal.aborted || current !== generation.current) return;
                viewer.current.plugin.managers.camera.reset(); setReady(true);
            } catch (e) {if (!controller.signal.aborted && current === generation.current) setError(e instanceof Error ? e.message : 'Unable to load preview');}
        });
        return () => {controller.abort(); generation.current++; resize.disconnect(); colors.disconnect();};
    }, [previewKey]);
    useEffect(() => () => {generation.current++; void queue.current.catch(() => {}).then(() => {viewer.current?.plugin.dispose(); viewer.current = null;});}, []);
    useEffect(() => {
        if (!ready || !viewer.current || !model.current) return;
        const current = generation.current;
        queue.current = queue.current.catch(() => {}).then(async () => {
            if (current === generation.current) await setTrajectoryFrame(viewer.current.plugin, model.current, frame);
        }).catch(e => {setError(String(e)); play(false);});
    }, [frame, ready]);
    useEffect(() => {
        if (!playing || !ready) return;
        // Await rendering before scheduling another frame; slow devices cannot build a backlog.
        let active = true; let timer: ReturnType<typeof setTimeout>;
        void queue.current.then(() => {if (active) timer = setTimeout(() => setFrame(f => (f + 1) % preview.frames.length), 150);});
        return () => {active = false; clearTimeout(timer);};
    }, [playing, ready, frame, previewKey]);
    const provenance = preview.frames[frame];
    return <section className="panel" style={{marginBottom: 20}}><div className="panel-head"><h3>Trajectory playback</h3><select aria-label="Trajectory replica" value={selected} onChange={e => select(Number(e.target.value))}>{previews.map((p, i) => <option value={i} key={p.label}>{p.label}</option>)}</select></div>{error && <Notice tone="error">{error}</Notice>}<div ref={host} style={{height: 470, position: 'relative'}} aria-label="Molecular trajectory viewer"/><div className="panel-body"><div className="flex"><Button kind="sm" disabled={!ready} onClick={() => play(v => !v)}>{playing ? 'Pause' : 'Play'}</Button><input type="range" aria-label="Preview frame" min="0" max={preview.frames.length - 1} value={frame} disabled={!ready} style={{flex: 1}} onChange={e => {play(false); setFrame(Number(e.target.value));}}/><span className="mono small">{frame + 1} / {preview.frames.length}</span></div><p className="muted small">Source frame {provenance?.source_frame} · {provenance?.time_ns.toFixed(4)} ns · Segment {(provenance?.segment ?? 0) + 1}. Sampled preview; structural metrics use the configured analysis stride. Connectivity is preserved; bond orders are unspecified.</p>{!ready && !error && <p>Loading bounded trajectory preview…</p>}</div></section>;
}
