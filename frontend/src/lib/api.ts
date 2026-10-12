export type JobSummary = {
  job_id: string;
  job_name?: string | null;
  tool_name: string;
  plugin_section?: string | null;
  backend: string;
  status: string;
  created_at: string;
  started_at?: string | null;
  finished_at?: string | null;
  run_directory?: string | null;
};

export type JobDetail = JobSummary & {
  metadata?: Record<string, unknown>;
  artifacts: Array<{
    artifact_id: string;
    label: string;
    path: string;
    mime_type: string;
    size_bytes: number;
    modified_at?: string | null;
    download_url: string;
  }>;
  results?: Record<string, unknown> | null;
  results_meta?: {
    available: boolean;
    size_bytes: number;
    inline_loaded: boolean;
  };
};

export async function apiPost<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(withBase(path), { method: "POST", credentials: "same-origin", ...init });
  if (!res.ok) {
    throw new Error(`API error: ${res.status}`);
  }
  return res.json();
}

const BASE_PATH = (window as any).__BASE_PATH__ ?? "";

const withBase = (path: string) => `${BASE_PATH}${path}`;

export async function apiGet<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(withBase(path), { credentials: "same-origin", ...init });
  if (!res.ok) {
    throw new Error(`API error: ${res.status}`);
  }
  return res.json();
}

export async function apiDelete<T>(path: string): Promise<T> {
  const res = await fetch(withBase(path), { method: "DELETE", credentials: "same-origin" });
  if (!res.ok) {
    throw new Error(`API error: ${res.status}`);
  }
  return res.json();
}

export function subscribeToJobStatus(onMessage: (payload: any) => void): EventSource {
  const source = new EventSource(withBase("/api/v1/jobs-stream"));
  source.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      onMessage(data);
    } catch {
      onMessage({ raw: event.data });
    }
  };
  return source;
}

export function subscribeToLogs(
  jobId: string,
  stream: "stdout" | "stderr",
  onLine: (line: string) => void,
  options?: { tailKb?: number }
): EventSource {
  const query = new URLSearchParams();
  query.set("tail_kb", String(options?.tailKb ?? 128));
  const source = new EventSource(withBase(`/api/v1/jobs/${jobId}/logs/${stream}?${query.toString()}`));
  source.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      onLine(String(data.line ?? ""));
    } catch {
      onLine(event.data);
    }
  };
  source.onerror = () => {
    source.close();
  };
  return source;
}
