import React, { useState } from 'react';
import { apiDelete, type JobSummary } from '../lib/api';
import { useResource } from '../lib/hooks';
import { Button, Modal, Notice } from './WorkbenchUI';

type DeletionPreview = {
    job_id: string;
    job_count: number;
    child_count: number;
    run_directories: string[];
    can_delete_files: boolean;
    file_deletion_error: string | null;
};

export async function deleteJob(jobId: string, deleteFiles: boolean) {
    return apiDelete<{ deleted: boolean; cleanup_paths: string[] }>(
        `/api/v1/jobs/${encodeURIComponent(jobId)}?delete_files=${deleteFiles}`,
    );
}

/** All tools use the same explicit record/file choice and server-validated family removal. */
export function DeleteJobButton({ job, disabled, onDeleted }: {
    job: JobSummary;
    disabled?: boolean;
    onDeleted: () => void;
}) {
    const [open, setOpen] = useState(false), [deleteFiles, setDeleteFiles] = useState(false);
    const [busy, setBusy] = useState(false), [error, setError] = useState(''), [revision, setRevision] = useState(0);
    const [cleanup, setCleanup] = useState<string[]>([]);
    const preview = useResource<DeletionPreview>(open && !cleanup.length ? `/api/v1/jobs/${encodeURIComponent(job.job_id)}/deletion` : null, revision);
    const plan = !preview.loading && !preview.error ? preview.data : null;
    const reason = job.metadata?.parent_job_id ? 'Delete tasks from their parent workflow.' :
        ['PENDING', 'RUNNING'].includes(job.status) ? 'Cancel the job and wait for execution to stop before deleting it.' : '';
    const close = () => { if (!busy) setOpen(false); };
    const remove = async () => {
        setBusy(true); setError('');
        try {
            const result = await deleteJob(job.job_id, deleteFiles);
            if (result.cleanup_paths.length)
                setCleanup(result.cleanup_paths);
            else
                onDeleted();
        }
        catch (e) {
            setError((e as Error).message);
            setRevision(value => value + 1);
        }
        finally { setBusy(false); }
    };
    return <><Button icon="trash" disabled={disabled || Boolean(reason)} title={reason || 'Delete this job'} onClick={() => { setError(''); setDeleteFiles(false); setOpen(true); }}>Delete job</Button>
        {open && <Modal title={cleanup.length ? 'Job deleted; file cleanup incomplete' : 'Delete this job?'} onClose={cleanup.length ? onDeleted : close}
            actions={cleanup.length ? <Button kind="primary" onClick={onDeleted}>Back to jobs</Button> : <>
                <Button disabled={busy} onClick={close}>Keep job</Button>
                <Button kind="danger" disabled={busy || !plan || (deleteFiles && !plan.can_delete_files)} onClick={() => void remove()}>{busy ? 'Deleting…' : deleteFiles ? 'Delete job and files' : 'Delete job'}</Button>
            </>}>
            {cleanup.length ? <><Notice tone="warning">The job records were removed. These directories could not be fully removed and remain available for manual cleanup:</Notice>{cleanup.map(path => <p key={path} className="artifact-path mono">{path}</p>)}</> : <>
                <p>Remove <strong>{job.job_name || job.job_id}</strong> from the job registry?{plan?.child_count ? ` This also removes ${plan.child_count} child job record${plan.child_count === 1 ? '' : 's'}.` : ''} This cannot be undone.</p>
                {preview.loading && <p className="muted">Checking job status, child tasks and file ownership…</p>}
                {preview.error && <Notice tone="error">{preview.error}</Notice>}
                {plan && <>
                    <label className="check-field" style={{ marginTop: 18 }}><input type="checkbox" disabled={busy || !plan.can_delete_files} checked={deleteFiles} onChange={event => setDeleteFiles(event.target.checked)}/>Also delete results, logs and other files in the job directories</label>
                    {plan.file_deletion_error && <p className="muted small">{plan.file_deletion_error}</p>}
                    {deleteFiles ? <><Notice tone="warning">All files in the directories below will be permanently removed. Jobs or drafts that reference them will lose access.</Notice>{plan.run_directories.length ? plan.run_directories.map(path => <p key={path} className="artifact-path mono">{path}</p>) : <p className="muted small">No job directories remain on disk.</p>}</> : <p className="muted small">Files are kept on disk. Only the job and child job records are removed.</p>}
                </>}
                {error && <Notice tone="error">{error}</Notice>}
            </>}
        </Modal>}
    </>;
}
