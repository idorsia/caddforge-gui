import { useEffect, useState } from 'react';
import { apiGet, apiPost, ExportReport, JobDetail } from '../lib/api';
import { Button, Notice } from './WorkbenchUI';

export function ExportDetails({ report, working, error, onRetry }: {
    report?: ExportReport; working: boolean; error: string | null; onRetry: () => void;
}) {
    const active = report && ['pending', 'running', 'retrying'].includes(report.state);
    const complete = report?.state === 'complete';
    return <section className="panel" style={{ marginBottom: 18 }} aria-label="Result export">
        <div className="panel-head"><div><h3>Result export</h3><p>{complete ? 'All expected results have been verified at the export destination.' : active ? 'Export recovery runs in the background.' : 'Copy results into one export directory.'}</p></div>
            <Button kind="sm" disabled={working || Boolean(active)} onClick={onRetry}>{working || active ? 'Export queued' : complete ? 'Verify export' : report?.state === 'needs_attention' ? 'Retry export' : 'Export results'}</Button></div>
        {report && report.state !== 'not_requested' && <div className="panel-body">
            <div className="flex"><strong>{report.state.replaceAll('_', ' ')}</strong><span>{report.verified_files} / {report.total_files} files verified</span></div>
            {report.total_files > 0 && <progress aria-label="Export files verified" max={report.total_files} value={report.verified_files} style={{ width: '100%', marginTop: 8 }}/>}
            {report.destination && <p className="artifact-path">{report.destination}</p>}
            {report.pending_components.length > 0 && <p>Awaiting terminal evidence for {report.pending_components.join(', ')}.</p>}
            {report.error && <Notice tone="warning">{report.error}{report.next_retry_at ? ` · Next automatic retry: ${new Date(report.next_retry_at * 1000).toLocaleTimeString()}` : ' · Resolve the reported issue, then retry.'}</Notice>}
            <p className="muted small">Export status is independent of calculation status. Retrying an export does not rerun the calculation.</p>
        </div>}
        {error && <div className="panel-body"><Notice tone="warning">{error}</Notice></div>}
    </section>;
}

export function ExportPanel({ job }: { job: JobDetail }) {
    const [report, setReport] = useState(job.export);
    const [error, setError] = useState<string | null>(null);
    const [working, setWorking] = useState(false);
    const terminal = ['COMPLETED', 'FAILED', 'CANCELLED'].includes(job.status);
    const url = `/api/v1/jobs/${encodeURIComponent(job.job_id)}/export`;
    useEffect(() => {
        if (!terminal || job.metadata?.parent_job_id) return;
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout>;
        async function poll() {
            try {
                const value = await apiGet<ExportReport>(url, { signal: controller.signal });
                if (!controller.signal.aborted) { setReport(value); setError(null); }
            } catch (e) {
                if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Export status connection interrupted; last report retained.');
            } finally {
                if (!controller.signal.aborted) timer = setTimeout(poll, 5000);
            }
        }
        void poll();
        return () => { controller.abort(); clearTimeout(timer); };
    }, [url, terminal, job.metadata?.parent_job_id]);
    if (!terminal || job.metadata?.parent_job_id) return null;
    const retry = async () => {
        setWorking(true);
        try { setReport(await apiPost<ExportReport>(url, {})); setError(null); }
        catch (e) { setError(e instanceof Error ? e.message : 'Unable to queue export'); }
        finally { setWorking(false); }
    };
    return <ExportDetails report={report} working={working} error={error} onRetry={() => void retry()}/>;
}
