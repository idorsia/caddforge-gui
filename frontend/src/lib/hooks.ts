import { useEffect, useState } from 'react';
import { apiGet } from './api';
/** Retain the last successful payload across refresh failures; cancel stale requests. */
export function useResource<T>(url: string | null, revision = 0) {
    const [data, setData] = useState<T | null>(null), [error, setError] = useState<string | null>(null), [loading, setLoading] = useState(true);
    useEffect(() => { if (!url) {
        setLoading(false);
        return;
    } const controller = new AbortController(); setLoading(true); apiGet<T>(url, { signal: controller.signal }).then(value => { if (!controller.signal.aborted) {
        setData(value);
        setError(null);
    } }).catch(e => { if (!controller.signal.aborted)
        setError(e.message || 'Unable to load data'); }).finally(() => { if (!controller.signal.aborted)
        setLoading(false); }); return () => controller.abort(); }, [url, revision]);
    return { data, error, loading };
}
