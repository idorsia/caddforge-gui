import React from 'react';
import type { JobProgress, ProgressSnapshot } from '../lib/progress';
import { relativeTime } from './WorkbenchUI';
export function ProgressReport({ item, fallback, compact = false }: {
    item?: JobProgress;
    fallback?: ProgressSnapshot | null;
    compact?: boolean;
}) {
    const progress = item?.progress || fallback;
    const counts = item?.children || {};
    const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
    const finished = (counts.COMPLETED || 0) + (counts.FAILED || 0) + (counts.CANCELLED || 0);
    const measured = typeof progress?.percent === 'number' && Number.isFinite(progress.percent);
    const eta = !progress?.stale && typeof progress?.eta_seconds === 'number' ? progress.eta_seconds : null;
    return <div className={`live-progress ${compact ? 'progress-compact' : ''}`}>
    {progress ? <>
      <div className="between"><strong>{(progress.stage || 'Current stage').replace(/_/g, ' ')}</strong>
        <small className="muted">{progress.stale ? 'Snapshot is stale' : progress.updated_at ? `Updated ${relativeTime(progress.updated_at)}` : 'Latest recorded snapshot'}</small></div>
      {progress.summary && !compact && <p className="muted small">{progress.summary}</p>}
      {measured ? <><progress value={Math.max(0, Math.min(100, progress.percent!))} max={100} aria-label="Current stage progress"/>
        <small>{progress.percent!.toFixed(1)}% of this stage{progress.total && progress.unit !== 'percent of replica dynamics' ? ` · ${progress.current ?? 0}/${progress.total} ${progress.unit || 'items'}` : ''}</small></> :
                progress.status === 'running' ? <progress aria-label="Current stage activity"/> : null}
      {(typeof progress.succeeded === 'number' || typeof progress.failed === 'number') && <small className="muted">{progress.succeeded || 0} successful · {progress.failed || 0} failed</small>}
      {typeof progress.simulated_ns==='number'&&Number.isFinite(progress.simulated_ns)&&<div className="small muted">{progress.simulated_ns.toPrecision(4)} / {typeof progress.target_ns==='number'&&Number.isFinite(progress.target_ns)?progress.target_ns.toPrecision(4):'?'} ns{typeof progress.ns_per_day==='number'&&Number.isFinite(progress.ns_per_day)?` · ${progress.ns_per_day.toPrecision(3)} ns/day`:''}</div>}
      {progress.status==='completed'&&progress.eta_kind==='maximum-duration'&&measured&&progress.percent!<100&&<small>Finished early after passing the recorded calibration screen.</small>}
      <div className="small muted">{eta !== null ? `${progress.eta_kind === 'maximum-duration' ? 'ETA to stage maximum' : 'Stage ETA'}: ${eta < 60 ? 'less than 1 min' : `${Math.ceil(eta / 60)} min`}` : `ETA unavailable: ${progress.eta_unavailable_reason || 'no measured stage estimate'}`}</div>
      {!compact && <><small className="muted">{progress.eta_scope || 'Current stage only; excludes scheduler wait and later stages.'}</small>
        {progress.last_progress_at && <small className="muted" style={{ display: 'block' }}>Last measured advancement {relativeTime(progress.last_progress_at)} · Heartbeats indicate worker activity.</small>}</>}
    </> : <span className="muted small">Stage progress not yet recorded.</span>}
    {total > 0 && <div className="small" style={{ marginTop: 8 }}>{item?.task_label || 'Tasks'}: {finished}/{total} finished · {counts.RUNNING || 0} running · {counts.PENDING || 0} queued · {counts.FAILED || 0} failed{counts.INTERRUPTED ? ` · ${counts.INTERRUPTED} interrupted` : ''}{counts.NOT_RUN ? ` · ${counts.NOT_RUN} not run` : ''}{item?.reused_tasks ? ` · ${item.reused_tasks} reused` : ''}</div>}
  </div>;
}
