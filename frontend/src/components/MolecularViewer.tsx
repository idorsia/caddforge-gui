import React, { useEffect, useRef, useState } from 'react';
import { withBase, authHeaders, downloadArtifact } from '../lib/api';
import type { ResultRow } from '../lib/types';
import { IconButton, Notice } from './WorkbenchUI';
import { applyViewerTheme, createMolecularViewer } from '../lib/theme';
import { loadMolstar } from '../lib/molstar';
import { combineSceneStructures, parseSceneStructure, representAlignment } from '../lib/molecular';
type Viewer = {
    plugin: any;
};
/** Serialized scene updates prevent a slow earlier pose replacing a newer choice. */
export function MolecularViewer({ row = null, structure }: {
    row?: ResultRow | null;
    structure?: {url:string;format:string;name:string;label:string};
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
    const alignment = Boolean(row?.alignment_id);
    const primary = structure || row?.scene?.candidate || row?.scene?.ligand;
    const sceneKey = JSON.stringify([row?.pose_id, row?.scene, structure, protein, hydrogens, retry]);
    useEffect(() => {
        setDownloadError('');
        const controller = new AbortController();
        const current = ++generation.current;
        setStatus(primary ? (structure?'Loading recorded structure…':(alignment?'Loading alignment…':'Loading selected pose…')) : (alignment?'No exact candidate structure is available.':'No exact ligand structure is available.'));
        if (!primary) {
            queue.current = queue.current.catch(() => { }).then(() => viewer.current?.plugin.clear());
            return;
        }
        const selected = row;
        const selectedResource = primary;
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
                if (!structure && protein && (selected?.scene?.reference || selected?.scene?.receptor))
                    sources.push(await load((selected!.scene!.reference || selected!.scene!.receptor)!));
                if (current !== generation.current || !alive.current)
                    return;
                sources.push(await load(selectedResource));
                if (current !== generation.current || !alive.current)
                    return;
                const scene = await combineSceneStructures(instance.plugin, molstarLibrary.current, sources);
                const components = instance.plugin.managers.structure.component;
                await components.setOptions({ ...components.state.options, hydrogens: hydrogens ? 'all' : 'hide-all' });
                if (alignment) {
                    await representAlignment(instance.plugin, sources, hydrogens);
                    await instance.plugin.managers.camera.reset();
                } else await instance.plugin.builders.structure.representation.applyPreset(scene, 'auto', { ignoreHydrogens: !hydrogens, ignoreHydrogensVariant: 'all' });
                if (alive.current && current === generation.current) {
                    setLoadedKey(sceneKey);
                    setStatus('');
                }
            }
            catch (e) {
                if (alive.current && current === generation.current)
                    setStatus(`Unable to display this ${structure?"structure":alignment?"alignment":"pose"}: ${(e as Error).message}`);
            }
        });
        return () => controller.abort();
    }, [sceneKey]);
    useEffect(() => { viewer.current?.plugin.layout.setProps({ showControls: controls }); }, [controls]);
    const overlay = status || (loadedKey !== sceneKey ? (primary ? (structure?'Loading recorded structure…':(alignment?'Loading alignment…':'Loading selected pose…')) : (alignment?'No exact candidate structure is available.':'No exact ligand structure is available.')) : '');
    return <section className={`panel viewer-panel molecular-viewer ${expanded ? 'viewer-expanded' : ''}`}><div className="viewer-toolbar"><div className="viewer-title">{structure?.label || String(row?.candidate_id || row?.ligand || 'Select a result')} <span className="muted">{!alignment && row?.pose_rank ? `/ Pose ${row.pose_rank}` : ''}</span><small>{structure?"Recorded structure coordinates":(alignment?"Recorded candidate–reference alignment":"Recorded protein–ligand coordinates")}</small></div><div className="flex"><IconButton icon="download" label={structure?"Download this recorded structure":(alignment?"Download aligned candidate":"Download this exact ligand pose")} disabled={!primary} onClick={() => { if(structure)void downloadArtifact(structure.url,structure.name).catch(error=>setDownloadError(error.message)); else if (primary)
        void downloadArtifact(primary.url, `${String(row?.candidate_id || row?.ligand || 'ligand').replace(/[\\/:*?"<>|]/g, '_')}_pose_${row?.pose_rank || 1}.sdf`).catch(error => setDownloadError(error.message)); }}/><IconButton icon="fit" label="Fit structures" disabled={Boolean(status)} onClick={() => viewer.current?.plugin.managers.camera.reset()}/><IconButton icon="settings" label="Molecular viewer controls and measurements" disabled={Boolean(status)} onClick={() => setControls(v => !v)}/><IconButton icon={expanded ? 'close' : 'external'} label={expanded ? 'Close expanded viewer' : 'Expand molecular viewer'} onClick={() => setExpanded(v => !v)}/></div></div><div className="viewer-stage"><div ref={host} className="molstar-host"/>{overlay && <div className="scene-status" role="status"><span>{overlay}</span>{overlay.startsWith('Unable') && <button className="text-link" onClick={() => setRetry(v => v + 1)}>Retry</button>}</div>}</div><div className="viewer-controls">{!structure&&<label><input type="checkbox" checked={protein && Boolean(row?.scene?.reference || row?.scene?.receptor)} disabled={!(row?.scene?.reference || row?.scene?.receptor)} onChange={e => setProtein(e.target.checked)}/>{alignment?"Reference":"Protein"}</label>}<label><input type="checkbox" checked={hydrogens} onChange={e => setHydrogens(e.target.checked)}/>Hydrogens</label><span className="spacer"/><span className="small muted">Drag to rotate · Scroll to zoom</span></div>{downloadError && <Notice tone="error">{downloadError}</Notice>}{row?.scene_error && <div style={{ padding: 12 }}><Notice tone="warning">{row.scene_error}</Notice></div>}<div className="pose-info"><div className="between"><h4>{structure?"Selected structure":(alignment?"Selected alignment":"Selected pose")}</h4>{row?.scene?.complex && <button className="text-link small" onClick={() => void downloadArtifact(row.scene!.complex!.url, row.scene!.complex!.name.replace(/\.gz$/, '')).catch(error => setDownloadError(error.message))}>Download complex</button>}{row?.scene?.receptor && <span className="pill">Matched receptor</span>}</div>{structure?<p className="small muted">Recorded coordinates · No implicit alignment · {structure.name}</p>:<><div className="scene-provenance" style={{ marginTop: 13 }}><div><small>{alignment?"Alignment identity":"Pose identity"}</small>{row?.alignment_id || row?.pose_id || '—'}<div className="artifact-path">{row?.scene?.candidate?.name || row?.scene?.ligand?.name || 'No recorded candidate artifact'}</div><small style={{ marginTop: 6 }}>Source record {row?.scene?.candidate?.source_record_index ?? row?.scene?.ligand?.source_record_index ?? '—'}</small></div><div><small>{alignment?"Reference":"Receptor state"}</small><div className="artifact-path">{row?.scene?.reference?.name || row?.scene?.receptor?.name || 'Single molecule view'}</div><small style={{ marginTop: 6 }}>Original coordinates · No implicit alignment</small></div></div></>}</div></section>;
}
