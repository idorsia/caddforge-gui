import React, { useEffect, useRef, useState } from 'react';
import { withBase, authHeaders, downloadArtifact } from '../lib/api';
import type { ResultRow } from '../lib/types';
import { IconButton, Notice } from './WorkbenchUI';
import { applyViewerTheme, createMolecularViewer } from '../lib/theme';
import { combineSceneStructures, parseSceneStructure } from '../lib/molecular';
type Viewer = {
    plugin: any;
};
let library: Promise<any> | null = null;
function loadMolstar(): Promise<any> {
    const win = window as unknown as {
        molstar?: any;
    };
    if (win.molstar?.Viewer)
        return Promise.resolve(win.molstar);
    if (library)
        return library;
    library = new Promise((resolve, reject) => {
        let style = document.querySelector<HTMLLinkElement>('link[data-caddforge-molstar]');
        if (!style) {
            style = document.createElement('link');
            style.rel = 'stylesheet';
            style.href = withBase('/static/vendor/molstar/molstar.css');
            style.dataset.caddforgeMolstar = 'true';
            document.head.appendChild(style);
        }
        const script = document.createElement('script');
        script.src = withBase('/static/vendor/molstar/molstar.js');
        script.onload = () => win.molstar?.Viewer ? resolve(win.molstar) : reject(new Error('Molecular viewer did not initialize'));
        script.onerror = () => { script.remove(); library = null; reject(new Error('Unable to load the bundled molecular viewer')); };
        document.head.appendChild(script);
    });
    return library;
}
/** Serialized scene updates prevent a slow earlier pose replacing a newer choice. */
export function MolecularViewer({ row }: {
    row: ResultRow | null;
}) {
    const host = useRef<HTMLDivElement>(null), viewer = useRef<Viewer | null>(null), generation = useRef(0), queue = useRef<Promise<unknown>>(Promise.resolve()), alive = useRef(true);
    const molstarLibrary = useRef<any>(null);
    const [protein, setProtein] = useState(true), [hydrogens, setHydrogens] = useState(false), [controls, setControls] = useState(false), [expanded, setExpanded] = useState(false), [status, setStatus] = useState(''), [retry, setRetry] = useState(0);
    const [loadedKey, setLoadedKey] = useState(''), [downloadError, setDownloadError] = useState('');
    useEffect(() => {
        alive.current = true;
        const observer = new ResizeObserver(() => viewer.current?.plugin?.canvas3d?.requestResize?.());
        const themeObserver = new MutationObserver(() => {
            if (viewer.current)
                applyViewerTheme(viewer.current.plugin, document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
        });
        themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
        if (host.current)
            observer.observe(host.current);
        return () => { alive.current = false; generation.current++; observer.disconnect(); themeObserver.disconnect(); void queue.current.catch(() => { }).then(() => { viewer.current?.plugin.dispose(); viewer.current = null; }); };
    }, []);
    const sceneKey = JSON.stringify([row?.pose_id, row?.scene, protein, hydrogens, retry]);
    useEffect(() => {
        setDownloadError('');
        const controller = new AbortController();
        const current = ++generation.current;
        setStatus(row?.scene?.ligand ? 'Loading selected pose…' : 'No exact ligand structure is available.');
        if (!row?.scene?.ligand) {
            queue.current = queue.current.catch(() => { }).then(() => viewer.current?.plugin.clear());
            return;
        }
        const selected = row;
        queue.current = queue.current.catch(() => { }).then(async () => {
            if (!alive.current || current !== generation.current)
                return;
            try {
                if (!viewer.current) {
                    const molstar = await loadMolstar();
                    if (!alive.current || current !== generation.current || !host.current)
                        return;
                    const created = await createMolecularViewer(molstar, host.current, document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
                    if (!alive.current) {
                        created.plugin.dispose();
                        return;
                    }
                    viewer.current = created;
                    molstarLibrary.current = molstar;
                    applyViewerTheme(created.plugin, document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
                }
                const instance = viewer.current!;
                const load = async (resource: {
                    url: string;
                    format: string;
                }) => {
                    const response = await fetch(withBase(resource.url), { headers: authHeaders(), signal: controller.signal });
                    if (!response.ok)
                        throw new Error((await response.json().catch(() => ({ detail: null }))).detail || `Structure request failed (${response.status})`);
                    return parseSceneStructure(instance.plugin, await response.text(), resource.format);
                };
                await instance.plugin.clear();
                if (current !== generation.current || !alive.current)
                    return;
                const sources = [];
                if (protein && selected.scene?.receptor)
                    sources.push(await load(selected.scene.receptor));
                if (current !== generation.current || !alive.current)
                    return;
                sources.push(await load(selected.scene!.ligand!));
                if (current !== generation.current || !alive.current)
                    return;
                const scene = await combineSceneStructures(instance.plugin, molstarLibrary.current, sources);
                const components = instance.plugin.managers.structure.component;
                await components.setOptions({ ...components.state.options, hydrogens: hydrogens ? 'all' : 'hide-all' });
                await instance.plugin.builders.structure.representation.applyPreset(scene, 'auto', { ignoreHydrogens: !hydrogens, ignoreHydrogensVariant: 'all' });
                if (alive.current && current === generation.current) {
                    setLoadedKey(sceneKey);
                    setStatus('');
                }
            }
            catch (e) {
                if (alive.current && current === generation.current)
                    setStatus(`Unable to display this pose: ${(e as Error).message}`);
            }
        });
        return () => controller.abort();
    }, [sceneKey]);
    useEffect(() => { viewer.current?.plugin.layout.setProps({ showControls: controls }); }, [controls]);
    const overlay = status || (loadedKey !== sceneKey ? (row?.scene?.ligand ? 'Loading selected pose…' : 'No exact ligand structure is available.') : '');
    return <section className={`panel viewer-panel molecular-viewer ${expanded ? 'viewer-expanded' : ''}`}><div className="viewer-toolbar"><div className="viewer-title">{row?.ligand || 'Select a pose'} <span className="muted">{row?.pose_rank ? `/ Pose ${row.pose_rank}` : ''}</span><small>Recorded protein–ligand coordinates</small></div><div className="flex"><IconButton icon="download" label="Download this exact ligand pose" disabled={!row?.scene?.ligand} onClick={() => { if (row?.scene?.ligand)
        void downloadArtifact(row.scene.ligand.url, `${String(row.ligand || 'ligand').replace(/[\\/:*?"<>|]/g, '_')}_pose_${row.pose_rank || 1}.sdf`).catch(error => setDownloadError(error.message)); }}/><IconButton icon="fit" label="Fit structures" disabled={Boolean(status)} onClick={() => viewer.current?.plugin.managers.camera.reset()}/><IconButton icon="settings" label="Molecular viewer controls and measurements" disabled={Boolean(status)} onClick={() => setControls(v => !v)}/><IconButton icon={expanded ? 'close' : 'external'} label={expanded ? 'Close expanded viewer' : 'Expand molecular viewer'} onClick={() => setExpanded(v => !v)}/></div></div><div className="viewer-stage"><div ref={host} className="molstar-host"/>{overlay && <div className="scene-status" role="status"><span>{overlay}</span>{overlay.startsWith('Unable') && <button className="text-link" onClick={() => setRetry(v => v + 1)}>Retry</button>}</div>}</div><div className="viewer-controls"><label><input type="checkbox" checked={protein && Boolean(row?.scene?.receptor)} disabled={!row?.scene?.receptor} onChange={e => setProtein(e.target.checked)}/>Protein</label><label><input type="checkbox" checked={hydrogens} onChange={e => setHydrogens(e.target.checked)}/>Hydrogens</label><span className="spacer"/><span className="small muted">Drag to rotate · Scroll to zoom</span></div>{downloadError && <Notice tone="error">{downloadError}</Notice>}{row?.scene_error && <div style={{ padding: 12 }}><Notice tone="warning">{row.scene_error}</Notice></div>}<div className="pose-info"><div className="between"><h4>Selected pose</h4>{row?.scene?.complex && <button className="text-link small" onClick={() => void downloadArtifact(row.scene!.complex!.url, row.scene!.complex!.name.replace(/\.gz$/, '')).catch(error => setDownloadError(error.message))}>Download complex</button>}{row?.scene?.receptor && <span className="pill">Matched receptor</span>}</div><div className="scene-provenance" style={{ marginTop: 13 }}><div><small>Pose identity</small>{row?.pose_id || '—'}<div className="artifact-path">{row?.scene?.ligand?.name || 'No recorded ligand artifact'}</div><small style={{ marginTop: 6 }}>Source record {row?.scene?.ligand?.source_record_index ?? '—'}</small></div><div><small>Receptor state</small><div className="artifact-path">{row?.scene?.receptor?.name || 'Ligand-only view'}</div><small style={{ marginTop: 6 }}>Original coordinates · No implicit alignment</small></div></div></div></section>;
}
