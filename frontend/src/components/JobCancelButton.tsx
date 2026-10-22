import React from 'react';
import type { JobSummary } from '../lib/api';
import { Button } from './WorkbenchUI';

/** Counts cover every descendant, independently of the visible task page. */
export function JobCancelButton({ job, statusCounts, disabled, onClick }: {
    job: JobSummary;
    statusCounts?: Record<string, number>;
    disabled?: boolean;
    onClick: () => void;
}) {
    const active = ['PENDING', 'RUNNING'].includes(job.status);
    const activeChildren = (statusCounts?.PENDING || 0) + (statusCounts?.RUNNING || 0);
    if (!active && !activeChildren) return null;
    return <Button icon="stop" disabled={disabled} onClick={onClick}>
        {active ? 'Cancel job' : 'Cancel child tasks'}
    </Button>;
}
