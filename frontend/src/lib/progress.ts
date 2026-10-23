import { useEffect, useState } from 'react';
import { postJson } from './api';
export type ProgressSnapshot = {
    simulated_ns?: number; target_ns?: number; ns_per_day?: number;
    stage?: string;
    summary?: string;
    status?: string;
    stale?: boolean;
    percent?: number | null;
    current?: number | null;
    total?: number | null;
    unit?: string;
    succeeded?: number;
    failed?: number;
    updated_at?: string;
    last_progress_at?: string;
    eta_seconds?: number | null;
    eta_scope?: string;
    eta_kind?: string;
    eta_unavailable_reason?: string;
};
export type JobProgress = {
    progress: ProgressSnapshot | null;
    children: Record<string, number>;
    reused_tasks?: number;
    task_label?: string;
    active: boolean;
};
/** Watch only visible jobs; independent of backend status events. */
export function watchJobProgress(jobIds: string[], onUpdate: (items: Record<string, JobProgress>) => void, onError: (error: string) => void) {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;
    const ids = [...new Set(jobIds)].slice(0, 50);
    const poll = async () => {
        if (disposed || document.hidden || !ids.length)
            return;
        const request = new AbortController();
        controller = request;
        try {
            const response = await postJson<{
                items: Record<string, JobProgress>;
            }>('/api/v1/jobs/progress', { job_ids: ids }, request.signal);
            if (disposed || request.signal.aborted)
                return;
            onUpdate(response.items);
            onError('');
            if (Object.values(response.items).some(item => item.active))
                timer = setTimeout(() => void poll(), 5000);
        }
        catch (error) {
            if (disposed || request.signal.aborted)
                return;
            onError((error as Error).message);
            timer = setTimeout(() => void poll(), 10000);
        }
    };
    const visibility = () => {
        if (timer)
            clearTimeout(timer);
        controller?.abort();
        if (!document.hidden)
            void poll();
    };
    document.addEventListener('visibilitychange', visibility);
    void poll();
    return () => {
        disposed = true;
        controller?.abort();
        if (timer)
            clearTimeout(timer);
        document.removeEventListener('visibilitychange', visibility);
    };
}
export function useJobProgress(jobIds: string[], revision = 0) {
    const key = JSON.stringify([...new Set(jobIds)].slice(0, 50));
    const [items, setItems] = useState<Record<string, JobProgress>>({});
    const [error, setError] = useState('');
    useEffect(() => watchJobProgress(JSON.parse(key), setItems, setError), [key, revision]);
    return { items, error };
}
