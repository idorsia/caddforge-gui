import React, { useEffect, useMemo, useState } from 'react';
import { postJson } from '../lib/api';
import type { ConfigData } from '../lib/types';
import { useResource } from '../lib/hooks';
import { MolecularViewer } from './MolecularViewer';
import { Notice } from './WorkbenchUI';

type Residue = { id: string; chain: string; label: string; aa: string; start: number; end: number };
type Preview = {
    sha: string;
    mmcif: string;
    protein?: string;
    residues: Residue[];
    components: { id: string; name: string; included: boolean }[];
};
type Score = {
    name: string;
    sequence: string;
    mean_log_probability: string;
    changes: string;
    structure: string;
};
const endpoint = '/api/v1/ext/structure/ligandmpnn';
const scene = (mmcif: string, label: string) => ({
    title: label,
    description: label,
    structures: [{ mmcif, label }],
});

export function updateLigandMPNNDraft(previous: ConfigData, next: ConfigData) {
    if (next.input_path !== previous.input_path || next.bundle !== previous.bundle) {
        next.residues = [];
        delete next.expected_sha256;
    }
    if (next.operation === 'score') next.pack_side_chains = false;
    if (next.operation === 'design') delete next.variants;
}

export function LigandMPNNEditor({
    config,
    onChange,
}: {
    config: ConfigData;
    onChange: (patch: ConfigData) => void;
}) {
    const path = config.bundle || config.input_path;
    const source = (config.__gui_source_job_ids as string[] | undefined)?.[0];
    const [preview, setPreview] = useState<Preview>();
    const [error, setError] = useState('');
    const selected = new Set(Array.isArray(config.residues) ? (config.residues as string[]) : []);
    const bundle = !!config.bundle;
    useEffect(() => {
        setPreview(undefined);
        setError('');
        if (!path) return;
        const controller = new AbortController();
        postJson<Preview>(
            endpoint + '/preview',
            { path, package: bundle, source_job: source },
            controller.signal,
        )
            .then((data) => {
                if (controller.signal.aborted) return;
                if (config.expected_sha256 && data.sha !== config.expected_sha256)
                    throw new Error('Source changed. Select the structure again.');
                setPreview(data);
                if (!config.expected_sha256) onChange({ expected_sha256: data.sha });
            })
            .catch((e) => {
                if (!controller.signal.aborted) setError(e.message);
            });
        return () => controller.abort();
    }, [path, bundle, source, onChange]);
    const atoms = useMemo(() => {
        const ids = new Map<number, string>();
        for (const r of preview?.residues || []) for (let i = r.start; i < r.end; i++) ids.set(i, r.id);
        return ids;
    }, [preview]);
    if (!path) return <Notice>Choose a coordinate file or prepared package in Inputs.</Notice>;
    if (error) return <Notice tone="error">{error}</Notice>;
    if (!preview) return <p>Checking structure and residue identities…</p>;
    function toggle(id: string) {
        const next = new Set(selected);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        onChange({ residues: [...next] });
    }
    return (
        <div className="stack">
            <MolecularViewer
                preview={{
                    title: 'Input structure',
                    description: 'Visibility does not change engine inputs.',
                    structures: [
                        { label: 'All components', mmcif: preview.mmcif },
                        ...(preview.protein ? [{ label: 'Protein only', mmcif: preview.protein }] : []),
                    ],
                }}
                selection={{ atoms, ids: selected, toggle }}
            />
            <div className="flex">
                <strong>
                    {selected.size
                        ? selected.size + ' selected'
                        : 'All ' + preview.residues.length + ' residues included'}
                </strong>
                <button type="button" className="filter-chip" onClick={() => onChange({ residues: [] })}>
                    Reset to all
                </button>
            </div>
            {selected.size > 0 && (
                <div className="flex">
                    {preview.residues
                        .filter((r) => selected.has(r.id))
                        .map((r) => (
                            <button
                                type="button"
                                className="filter-chip"
                                key={r.id}
                                onClick={() => toggle(r.id)}
                            >
                                {r.label} ×
                            </button>
                        ))}
                </div>
            )}
            <p className="muted">
                Select positions on the structure or sequence. With no selection, all protein residues are
                included.
            </p>
            <div className="mpnn-sequence">
                {preview.residues.map((r, i) => (
                    <React.Fragment key={r.id}>
                        {r.chain !== preview.residues[i - 1]?.chain && <strong>Chain {r.chain}</strong>}
                        <button
                            type="button"
                            title={r.id}
                            aria-label={r.label + ' ' + r.aa}
                            aria-pressed={selected.has(r.id)}
                            onClick={() => toggle(r.id)}
                        >
                            {r.aa}
                        </button>
                    </React.Fragment>
                ))}
            </div>
            <details>
                <summary>Molecular context · {preview.components.length} components</summary>
                {preview.components.map((c) => (
                    <div key={c.id}>
                        {c.id} · {c.name} · {c.included ? 'Included' : 'Excluded from inference'}
                    </div>
                ))}
            </details>
        </div>
    );
}

function RecordDetail({ url, residues, row }: { url: string; residues: Residue[]; row: Score }) {
    const { data, error } = useResource<{ scores: Record<string, number>; mmcif?: string }>(url);
    const sequence = row.sequence.replaceAll('/', '');
    if (error) return <Notice tone="error">{error}</Notice>;
    if (!data) return <p>Loading record…</p>;
    return (
        <div className="stack">
            <h3>{row.name}</h3>
            <div className="mpnn-sequence">
                {residues.map((r, i) => (
                    <React.Fragment key={r.id}>
                        {r.chain !== residues[i - 1]?.chain && <strong>Chain {r.chain}</strong>}
                        <span
                            className={r.aa === sequence[i] ? '' : 'changed'}
                            title={
                                r.label +
                                ' ' +
                                r.aa +
                                ' → ' +
                                sequence[i] +
                                ' · log probability ' +
                                (data.scores[r.id]?.toFixed(3) ?? 'outside selection')
                            }
                        >
                            {sequence[i]}
                        </span>
                    </React.Fragment>
                ))}
            </div>
            <p className="muted">
                Highlighted positions differ from the input. Hover over a residue to inspect its log
                probability.
            </p>
            {data.mmcif && (
                <>
                    <Notice>Packed hypothesis. Review before downstream use.</Notice>
                    <MolecularViewer preview={scene(data.mmcif, row.name)} />
                </>
            )}
        </div>
    );
}

export function LigandMPNNResults({ jobId }: { jobId: string }) {
    const base = endpoint + '/results/' + encodeURIComponent(jobId);
    const { data, error } = useResource<{ rows: Score[]; residues: Residue[] }>(base);
    const [index, setIndex] = useState(0);
    const [sort, setSort] = useState<keyof Score>('mean_log_probability');
    const [direction, setDirection] = useState(-1);
    if (error) return <Notice tone="error">{error}</Notice>;
    if (!data) return <p>Loading LigandMPNN results…</p>;
    const rows = data.rows
        .map((r, i) => ({ ...r, i }))
        .sort(
            (a, b) =>
                direction *
                (sort === 'name' ? a.name.localeCompare(b.name) : Number(a[sort]) - Number(b[sort])),
        );
    return (
        <section className="panel">
            <div className="panel-head">
                <h2>LigandMPNN</h2>
            </div>
            <div className="panel-body stack">
                <p>
                    Mean log probabilities cover the selected positions. They do not measure binding affinity.
                </p>
                <div className="mpnn-table">
                    <table>
                        <thead>
                            <tr>
                                {Object.entries({
                                    name: 'Sequence',
                                    changes: 'Changes',
                                    mean_log_probability: 'Mean log probability',
                                }).map(([key, label]) => (
                                    <th key={key}>
                                        <button
                                            type="button"
                                            className="text-link"
                                            onClick={() => {
                                                setSort(key as keyof Score);
                                                setDirection(sort === key ? -direction : 1);
                                            }}
                                        >
                                            {label} {sort === key ? (direction === 1 ? '↑' : '↓') : ''}
                                        </button>
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((r) => (
                                <tr key={r.i} onClick={() => setIndex(r.i)}>
                                    <td>
                                        <button
                                            type="button"
                                            className={'filter-chip ' + (index === r.i ? 'active' : '')}
                                            aria-pressed={index === r.i}
                                        >
                                            {r.name}
                                        </button>
                                    </td>
                                    <td>{r.changes}</td>
                                    <td>{Number(r.mean_log_probability).toFixed(4)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                <RecordDetail
                    key={index}
                    url={base + '?index=' + index}
                    residues={data.residues}
                    row={data.rows[index]}
                />
            </div>
        </section>
    );
}
