import React, { useEffect, useMemo, useState } from "react";
import { apiGet, apiPost, JobDetail, subscribeToLogs } from "../lib/api";

const LOG_AUTOLOAD_LIMIT_BYTES = 50 * 1024 * 1024;

export const JobDetailPage: React.FC<{ jobId: string; onSelectJob: (jobId: string) => void }> = ({
  jobId,
  onSelectJob,
}) => {
  const [job, setJob] = useState<JobDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshingStatus, setRefreshingStatus] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [stdout, setStdout] = useState<string[]>([]);
  const [stderr, setStderr] = useState<string[]>([]);
  const [stdoutEnabled, setStdoutEnabled] = useState(false);
  const [stderrEnabled, setStderrEnabled] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalTitle, setModalTitle] = useState("");
  const [modalContent, setModalContent] = useState<React.ReactNode>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [killOpen, setKillOpen] = useState(false);

  useEffect(() => {
    const controller = new AbortController();

    setLoading(true);
    setJob(null);
    setStdout([]);
    setStderr([]);
    setStdoutEnabled(false);
    setStderrEnabled(false);

    apiGet<JobDetail>(`/api/v1/jobs/${jobId}`)
      .then((payload) => {
        if (controller.signal.aborted) {
          return;
        }
        setJob(payload);
        const stdoutArtifact = payload.artifacts.find((artifact) => artifact.label === "stdout.log");
        const stderrArtifact = payload.artifacts.find((artifact) => artifact.label === "stderr.log");
        setStdoutEnabled((stdoutArtifact?.size_bytes ?? 0) <= LOG_AUTOLOAD_LIMIT_BYTES);
        setStderrEnabled((stderrArtifact?.size_bytes ?? 0) <= LOG_AUTOLOAD_LIMIT_BYTES);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        setJob(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [jobId]);

  useEffect(() => {
    if (!job?.run_directory) {
      return;
    }
    const stdoutSource = stdoutEnabled
      ? subscribeToLogs(
          jobId,
          "stdout",
          (line) => {
            if (line) {
              setStdout((prev) => [...prev.slice(-200), line]);
            }
          },
          { tailKb: 128 }
        )
      : null;
    const stderrSource = stderrEnabled
      ? subscribeToLogs(
          jobId,
          "stderr",
          (line) => {
            if (line) {
              setStderr((prev) => [...prev.slice(-200), line]);
            }
          },
          { tailKb: 128 }
        )
      : null;
    return () => {
      stdoutSource?.close();
      stderrSource?.close();
    };
  }, [jobId, job?.run_directory, stdoutEnabled, stderrEnabled]);

  const resultsJson = useMemo(() => {
    if (!job?.results) return "";
    return JSON.stringify(job.results, null, 2);
  }, [job]);

  const stdoutArtifact = useMemo(
    () => job?.artifacts.find((artifact) => artifact.label === "stdout.log") ?? null,
    [job]
  );
  const stderrArtifact = useMemo(
    () => job?.artifacts.find((artifact) => artifact.label === "stderr.log") ?? null,
    [job]
  );
  const slurmJobId = useMemo(() => {
    if (job?.backend !== "slurm") {
      return null;
    }
    const value = job.metadata?.slurm_job_id;
    return typeof value === "string" || typeof value === "number" ? String(value) : "—";
  }, [job]);

  const fetchJob = () => {
    setLoading(true);
    apiGet<JobDetail>(`/api/v1/jobs/${jobId}`)
      .then(setJob)
      .catch(() => setJob(null))
      .finally(() => setLoading(false));
  };

  const refreshJobStatus = async () => {
    setRefreshingStatus(true);
    try {
      await apiPost(`/api/v1/jobs/${jobId}/refresh-status`);
      fetchJob();
    } finally {
      setRefreshingStatus(false);
    }
  };

  const restartJob = async () => {
    setRestarting(true);
    try {
      const payload = await apiPost<{ item: JobDetail }>(`/api/v1/jobs/${jobId}/restart`);
      onSelectJob(payload.item.job_id);
    } finally {
      setRestarting(false);
    }
  };

  const basePath = (window as any).__BASE_PATH__ ?? "";
  const withBase = (path: string) => `${basePath}${path}`;

  const formatBytes = (size?: number | null): string => {
    if (!size || size <= 0) {
      return "0 B";
    }
    const units = ["B", "KB", "MB", "GB", "TB"];
    let value = size;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
      value /= 1024;
      unit += 1;
    }
    return `${value >= 10 || unit === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
  };

  const openArtifact = async (artifact: JobDetail["artifacts"][number]) => {
    try {
      const res = await fetch(withBase(artifact.download_url));
      if (!res.ok) {
        throw new Error("Failed to load artifact");
      }
      const mime = artifact.mime_type || res.headers.get("Content-Type") || "";
      setModalTitle(artifact.label);
      const isLog = artifact.label.toLowerCase().endsWith(".log") || artifact.path.toLowerCase().endsWith(".log");
      if (mime.startsWith("image/")) {
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        setModalContent(<img src={url} alt={artifact.label} style={{ maxWidth: "100%" }} />);
      } else if (
        mime.startsWith("text/") ||
        mime.includes("json") ||
        mime.includes("xml") ||
        mime.includes("yaml") ||
        isLog
      ) {
        const text = await res.text();
        setModalContent(<pre>{text}</pre>);
      } else {
        setModalContent(
          <div>
            <p>Preview not available for this file type.</p>
            <a href={withBase(artifact.download_url)}>Download</a>
          </div>
        );
      }
      setModalOpen(true);
    } catch {
      setModalTitle("Artifact");
      setModalContent(<div>Unable to load artifact.</div>);
      setModalOpen(true);
    }
  };

  if (loading) {
    return (
      <section className="page">
        <div className="card">
          <h3>Loading job</h3>
          <p>Fetching metadata, artifacts, and available logs.</p>
        </div>
      </section>
    );
  }

  if (!job) {
    return (
      <section className="page">
        <div className="empty-state">Job not found.</div>
      </section>
    );
  }

  return (
    <section className="page">
      <header className="page-header detail-header">
        <div>
          <h1>Job {job.job_id}</h1>
          <p>
            {job.tool_name} · {job.backend} · {job.status}
          </p>
        </div>
        <div className="detail-actions">
          <button className="primary" onClick={fetchJob}>
            Refresh
          </button>
          <button
            className="secondary status-refresh-button"
            onClick={refreshJobStatus}
            disabled={refreshingStatus}
          >
            {refreshingStatus ? "Refreshing Status..." : "Refresh Status"}
          </button>
          {job.status === "FAILED" && (
            <button className="primary" onClick={restartJob} disabled={restarting}>
              {restarting ? "Restarting..." : "Restart Job"}
            </button>
          )}
          {job.status !== "COMPLETED" && job.status !== "FAILED" && job.status !== "CANCELLED" && (
            <button className="danger" onClick={() => setKillOpen(true)}>
              Kill Job
            </button>
          )}
          <button className="delete-confirm" onClick={() => setDeleteOpen(true)}>
            Remove Job
          </button>
        </div>
      </header>
      <div className="detail-grid">
        <div className="card">
          <h3>Metadata</h3>
          <div className="meta-grid">
            <div>
              <span>Job Name</span>
              <strong>{job.job_name ?? "—"}</strong>
            </div>
            <div>
              <span>Status</span>
              <strong>{job.status}</strong>
            </div>
            {slurmJobId !== null && (
              <div>
                <span>Slurm Job ID</span>
                <strong>{slurmJobId}</strong>
              </div>
            )}
            <div>
              <span>Created</span>
              <strong>{new Date(job.created_at).toLocaleString()}</strong>
            </div>
            <div>
              <span>Started</span>
              <strong>{job.started_at ? new Date(job.started_at).toLocaleString() : "—"}</strong>
            </div>
            <div>
              <span>Finished</span>
              <strong>{job.finished_at ? new Date(job.finished_at).toLocaleString() : "—"}</strong>
            </div>
            <div>
              <span>Run dir</span>
              <strong>{job.run_directory ?? "—"}</strong>
            </div>
          </div>
        </div>
        <div className="card">
          <h3>Artifacts</h3>
          <div className="artifact-list">
            {job.artifacts.map((artifact) => (
              <button
                key={artifact.artifact_id}
                className="artifact-item"
                type="button"
                onClick={() => openArtifact(artifact)}
              >
                <span>{artifact.label}</span>
                <small>{artifact.mime_type}</small>
              </button>
            ))}
          </div>
        </div>
        <div className="card log-card">
          <h3>Stdout</h3>
          {!stdoutEnabled && stdoutArtifact ? (
            <div className="log-placeholder">
              <p>Stdout is large ({formatBytes(stdoutArtifact.size_bytes)}). Load the tail on demand.</p>
              <button className="secondary" onClick={() => setStdoutEnabled(true)}>
                Load Stdout Tail
              </button>
            </div>
          ) : (
            <pre className="log-viewer">{stdout.length ? stdout.join("\n") : "Loading stdout tail..."}</pre>
          )}
        </div>
        <div className="card log-card">
          <h3>Stderr</h3>
          {!stderrEnabled && stderrArtifact ? (
            <div className="log-placeholder">
              <p>Stderr is large ({formatBytes(stderrArtifact.size_bytes)}). Load the tail on demand.</p>
              <button className="secondary" onClick={() => setStderrEnabled(true)}>
                Load Stderr Tail
              </button>
            </div>
          ) : (
            <pre className="log-viewer">{stderr.length ? stderr.join("\n") : "Loading stderr tail..."}</pre>
          )}
        </div>
        <div className="card json-card">
          <h3>Results</h3>
          {job.results_meta?.available && !job.results_meta.inline_loaded ? (
            <div className="log-placeholder">
              <p>
                Results are large ({formatBytes(job.results_meta.size_bytes)}). They are not loaded
                automatically in the detail view.
              </p>
            </div>
          ) : (
            <pre className="json-viewer">{resultsJson || "No results available."}</pre>
          )}
        </div>
      </div>
      {modalOpen && (
        <div className="modal-backdrop" onClick={() => setModalOpen(false)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-header">
              <strong>{modalTitle}</strong>
              <button className="modal-close" onClick={() => setModalOpen(false)}>
                Close
              </button>
            </div>
            <div className="modal-body modal-content">{modalContent}</div>
          </div>
        </div>
      )}
      {deleteOpen && (
        <div className="modal-backdrop" onClick={() => setDeleteOpen(false)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-header">
              <strong>Delete job {job.job_id}?</strong>
              <button className="modal-close" onClick={() => setDeleteOpen(false)}>
                Cancel
              </button>
            </div>
            <div className="modal-body">
              <p>This will permanently remove the job and its run directory.</p>
              <div className="modal-actions">
                <button
                  className="delete-confirm"
                  onClick={async () => {
                    await fetch(withBase(`/api/v1/jobs/${job.job_id}`), { method: "DELETE" });
                    window.location.href = withBase("/jobs");
                  }}
                >
                  Delete
                </button>
                <button className="secondary" onClick={() => setDeleteOpen(false)}>
                  Keep
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {killOpen && (
        <div className="modal-backdrop" onClick={() => setKillOpen(false)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-header">
              <strong>Kill job {job.job_id}?</strong>
              <button className="modal-close" onClick={() => setKillOpen(false)}>
                Cancel
              </button>
            </div>
            <div className="modal-body">
              <p>This will terminate the job immediately.</p>
              <div className="modal-actions">
                <button
                  className="danger"
                  onClick={async () => {
                    await apiPost(`/api/v1/jobs/${job.job_id}/cancel`);
                    setKillOpen(false);
                    fetchJob();
                  }}
                >
                  Kill Job
                </button>
                <button className="secondary" onClick={() => setKillOpen(false)}>
                  Keep running
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
