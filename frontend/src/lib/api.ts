import type { FieldError } from './types';
export const BASE_PATH: string = (window as unknown as {
    __BASE_PATH__?: string;
}).__BASE_PATH__ ?? '';
export const withBase = (path: string) => path.startsWith(BASE_PATH + '/') && BASE_PATH ? path : BASE_PATH + path;
export type JobSummary = {
    job_id: string;
    completion_scope?: string;
    job_name?: string | null;
    tool_name: string;
    plugin_section?: string | null;
    backend: string;
    status: string;
    created_at: string;
    started_at?: string | null;
    finished_at?: string | null;
    run_directory?: string | null;
    metadata?: Record<string, unknown>;
};
export type Artifact = {
    artifact_id: string;
    label: string;
    path: string;
    mime_type: string;
    size_bytes: number;
    modified_at?: string | null;
    download_url: string;
};
export type ExportReport = {
    state: 'not_requested' | 'pending' | 'running' | 'retrying' | 'needs_attention' | 'complete';
    destination: string | null;
    verified_files: number;
    total_files: number;
    pending_components: string[];
    error: string | null;
    next_retry_at: number | null;
    attempts: number;
};
export type JobDetail = JobSummary & {
    terminal_diagnostics?: boolean; resumable?: boolean;
    export?: ExportReport;
    progress?: Record<string, unknown> | null;
    artifacts: Artifact[];
    results?: Record<string, unknown> | null;
    results_meta?: {
        available: boolean;
        size_bytes: number;
        inline_loaded: boolean;
    };
};
export class ApiError extends Error {
    constructor(public status: number, message: string, public errors: FieldError[] = []) { super(message); }
}
export function authHeaders(): Record<string, string> { try {
    const token = sessionStorage.getItem('caddforge-api-token');
    return token ? { Authorization: `Bearer ${token}` } : {};
}
catch {
    return {};
} }
export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    Object.entries(authHeaders()).forEach(([k, v]) => headers.set(k, v));
    if (typeof init.body === 'string' && !headers.has('Content-Type'))
        headers.set('Content-Type', 'application/json');
    const res = await fetch(withBase(path), { credentials: 'same-origin', ...init, headers });
    if (!res.ok) {
        const payload = await res.json().catch(() => ({ detail: res.statusText }));
        const detail = payload.detail;
        const errors: FieldError[] = Array.isArray(detail) ? detail : detail?.errors || [];
        throw new ApiError(res.status, typeof detail === 'string' ? detail : errors.map(e => `${e.loc?.join('.') || 'Configuration'}: ${e.msg}`).join('; ') || `Request failed (${res.status})`, errors);
    }
    return res.json();
}
export const apiGet = <T,>(path: string, init?: RequestInit) => apiRequest<T>(path, init);
export const apiPost = <T,>(path: string, init?: RequestInit) => apiRequest<T>(path, { method: 'POST', ...init });
export const apiDelete = <T,>(path: string) => apiRequest<T>(path, { method: 'DELETE' });
export const postJson = <T,>(path: string, data: unknown, signal?: AbortSignal) => apiPost<T>(path, { body: JSON.stringify(data), signal });
export type StreamSubscription = {
    close: () => void;
};
/** Fetch SSE retains token auth and reconnects without discarding loaded UI. */
function stream(path: string, onMessage: (payload: unknown) => void, onConnection?: (online: boolean) => void): StreamSubscription {
    let closed = false, timer: ReturnType<typeof setTimeout> | undefined, attempt = 0;
    let controller = new AbortController();
    const connect = async () => { controller = new AbortController(); try {
        const response = await fetch(withBase(path), { headers: { ...authHeaders(), Accept: 'text/event-stream' }, credentials: 'same-origin', signal: controller.signal });
        if (!response.ok || !response.body)
            throw new Error('Event stream unavailable');
        attempt = 0;
        onConnection?.(true);
        const reader = response.body.getReader(), decoder = new TextDecoder();
        let buffer = '';
        while (!closed) {
            const { done, value } = await reader.read();
            if (done)
                break;
            buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
            let boundary: number;
            while ((boundary = buffer.indexOf('\n\n')) >= 0) {
                const event = buffer.slice(0, boundary);
                buffer = buffer.slice(boundary + 2);
                const data = event.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n');
                if (!data)
                    continue;
                try {
                    onMessage(JSON.parse(data));
                }
                catch (error) {
                    if (error instanceof SyntaxError)
                        continue;
                    throw error;
                }
            }
        }
    }
    catch (error) {
        if (closed || controller.signal.aborted)
            return;
    } if (!closed) {
        onConnection?.(false);
        timer = setTimeout(() => void connect(), Math.min(15000, 1000 * 2 ** Math.min(attempt++, 4)));
    } };
    void connect();
    return { close() { closed = true; controller.abort(); if (timer)
            clearTimeout(timer); } };
}
export function subscribeToJobStatus(onMessage: (payload: any) => void, onConnection?: (online: boolean) => void): StreamSubscription { return stream('/api/v1/jobs-stream', onMessage, onConnection); }
export function subscribeToLogs(jobId: string, source: 'all' | 'stdout' | 'stderr', onLine: (line: string) => void, options?: {
    tailKb?: number;
    onReset?: () => void;
    onConnection?: (online: boolean) => void;
}): StreamSubscription { return stream(`/api/v1/jobs/${encodeURIComponent(jobId)}/logs/${source}?tail_kb=${options?.tailKb ?? 128}`, payload => { const p = payload as {
    line?: string;
    reset?: boolean;
}; if (p.reset)
    options?.onReset?.();
else if (p.line !== undefined)
    onLine(String(p.line)); }, options?.onConnection); }
/** Use authenticated fetch rather than leaking session tokens into download URLs. */
export async function downloadArtifact(url: string, name: string) { const response = await fetch(withBase(url), { headers: authHeaders() }); if (!response.ok)
    throw new Error(`Download failed (${response.status})`); const objectUrl = URL.createObjectURL(await response.blob()); const link = document.createElement('a'); link.href = objectUrl; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(objectUrl), 1000); }
