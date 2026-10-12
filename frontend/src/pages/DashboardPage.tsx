import React, { useEffect, useMemo, useState } from "react";
import { apiGet, subscribeToJobStatus } from "../lib/api";
import { NavItem } from "../lib/extensions";

type DashboardJob = {
  job_id: string;
  job_name?: string | null;
  tool_name: string;
  plugin_section?: string | null;
  backend: string;
  status: string;
  created_at: string;
  started_at?: string | null;
  finished_at?: string | null;
};

type DashboardData = {
  updated_at: string;
  totals: {
    total_jobs: number;
    active_jobs: number;
    running_jobs: number;
    pending_jobs: number;
    completed_today: number;
    failed_today: number;
    created_last_24h: number;
    tools_seen: number;
    backends_seen: number;
  };
  status: Record<string, number>;
  backend: Record<string, number>;
  tool: Record<string, number>;
  active_jobs: DashboardJob[];
  recent_jobs: DashboardJob[];
  recent_failures: DashboardJob[];
};

const STATUS_ORDER = ["RUNNING", "PENDING", "FAILED", "COMPLETED", "CANCELLED"];

const formatRelativeTime = (value?: string | null): string => {
  if (!value) {
    return "No timestamp";
  }
  const target = new Date(value).getTime();
  if (Number.isNaN(target)) {
    return "Unknown time";
  }
  const deltaSeconds = Math.round((target - Date.now()) / 1000);
  const abs = Math.abs(deltaSeconds);
  const formatter = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (abs < 60) {
    return formatter.format(deltaSeconds, "second");
  }
  if (abs < 3600) {
    return formatter.format(Math.round(deltaSeconds / 60), "minute");
  }
  if (abs < 86400) {
    return formatter.format(Math.round(deltaSeconds / 3600), "hour");
  }
  return formatter.format(Math.round(deltaSeconds / 86400), "day");
};

const formatTimestamp = (value?: string | null): string => {
  if (!value) {
    return "No timestamp";
  }
  return new Date(value).toLocaleString();
};

const sortEntries = (data: Record<string, number>, order: string[] = []) => {
  const rank = new Map(order.map((key, index) => [key, index]));
  return Object.entries(data).sort((left, right) => {
    const leftRank = rank.get(left[0]);
    const rightRank = rank.get(right[0]);
    if (leftRank !== undefined || rightRank !== undefined) {
      return (leftRank ?? Number.MAX_SAFE_INTEGER) - (rightRank ?? Number.MAX_SAFE_INTEGER);
    }
    return right[1] - left[1] || left[0].localeCompare(right[0]);
  });
};

const statusLabel = (job: DashboardJob): string => {
  if (job.status === "RUNNING") {
    return `Started ${formatRelativeTime(job.started_at ?? job.created_at)}`;
  }
  if (job.status === "PENDING") {
    return `Queued ${formatRelativeTime(job.created_at)}`;
  }
  if (job.status === "FAILED") {
    return `Failed ${formatRelativeTime(job.finished_at ?? job.created_at)}`;
  }
  if (job.status === "COMPLETED") {
    return `Finished ${formatRelativeTime(job.finished_at ?? job.created_at)}`;
  }
  return `Updated ${formatRelativeTime(job.finished_at ?? job.created_at)}`;
};

export const DashboardPage: React.FC<{
  onNavigate: (path: string) => void;
  launchpadItems: NavItem[];
}> = ({ onNavigate, launchpadItems }) => {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    const loadDashboard = async () => {
      try {
        const payload = await apiGet<DashboardData>("/api/v1/dashboard");
        if (!active) {
          return;
        }
        setData(payload);
        setError(null);
      } catch {
        if (!active) {
          return;
        }
        setError("Dashboard data is unavailable right now.");
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };

    loadDashboard();
    const source = subscribeToJobStatus(() => {
      void loadDashboard();
    });

    return () => {
      active = false;
      source.close();
    };
  }, []);

  const statusBreakdown = useMemo(
    () => sortEntries(data?.status ?? {}, STATUS_ORDER),
    [data]
  );
  const backendBreakdown = useMemo(() => sortEntries(data?.backend ?? {}), [data]);
  const toolBreakdown = useMemo(() => sortEntries(data?.tool ?? {}).slice(0, 6), [data]);
  const featuredLaunchpad = launchpadItems.slice(0, 6);

  if (loading && !data) {
    return (
      <section className="page dashboard-page">
        <div className="dashboard-loading card">
          <h3>Loading dashboard</h3>
          <p>Collecting recent jobs, tools, and backend activity.</p>
        </div>
      </section>
    );
  }

  if (!data) {
    return (
      <section className="page dashboard-page">
        <div className="dashboard-loading card">
          <h3>Dashboard unavailable</h3>
          <p>{error ?? "Unable to load dashboard data."}</p>
          <button className="primary" onClick={() => window.location.reload()}>
            Retry
          </button>
        </div>
      </section>
    );
  }

  const totalStatus = Object.values(data.status).reduce((sum, value) => sum + value, 0) || 1;
  const totalBackend = Object.values(data.backend).reduce((sum, value) => sum + value, 0) || 1;
  const totalTool = Object.values(data.tool).reduce((sum, value) => sum + value, 0) || 1;

  return (
    <section className="page dashboard-page">
      <div className="dashboard-hero">
        <div className="dashboard-hero-copy">
          <p className="dashboard-eyebrow">CADDForge control room</p>
          <h1>See what is running, what needs attention, and where to go next.</h1>
          <p className="dashboard-lede">
            Track active runs, jump into installed tools, and review the latest activity. Last
            refreshed {formatRelativeTime(data.updated_at)}.
          </p>
          <div className="dashboard-actions">
            <button className="primary" onClick={() => onNavigate("/jobs")}>
              Browse Jobs
            </button>
          </div>
          <div className="dashboard-signal-strip">
            <div className="signal-chip">
              <strong>{data.totals.created_last_24h}</strong>
              <span>Runs created in the last 24h</span>
            </div>
            <div className="signal-chip">
              <strong>{data.totals.tools_seen}</strong>
              <span>Tools active in this workspace</span>
            </div>
            <div className="signal-chip">
              <strong>{data.totals.backends_seen}</strong>
              <span>Backends represented</span>
            </div>
          </div>
        </div>

        <div className="hero-metrics">
          <div className="hero-stat accent-running">
            <span>Running now</span>
            <strong>{data.totals.running_jobs}</strong>
            <small>Jobs currently executing</small>
          </div>
          <div className="hero-stat accent-completed">
            <span>Completed today</span>
            <strong>{data.totals.completed_today}</strong>
            <small>Fresh output delivered</small>
          </div>
          <div className="hero-stat accent-failed">
            <span>Failed today</span>
            <strong>{data.totals.failed_today}</strong>
            <small>Needs review or rerun</small>
          </div>
          <div className="hero-stat accent-total">
            <span>Total tracked</span>
            <strong>{data.totals.total_jobs}</strong>
            <small>Registered workflow runs</small>
          </div>
        </div>
      </div>

      {data.totals.total_jobs === 0 ? (
        <div className="dashboard-empty card">
          <h3>No runs yet</h3>
          <p>
            Use the landing page as a launch surface: jump into one of the tool workspaces or open
            the jobs view once submissions start landing.
          </p>
          <div className="dashboard-actions">
            <button className="primary" onClick={() => onNavigate("/jobs")}>
              Open Jobs
            </button>
          </div>
        </div>
      ) : (
        <div className="dashboard-stage">
          <div className="card dashboard-panel dashboard-panel-wide">
            <div className="panel-header">
              <div>
                <h3>Live queue</h3>
                <p>Jobs that are currently running or waiting on a backend.</p>
              </div>
              <button className="secondary" onClick={() => onNavigate("/jobs")}>
                All jobs
              </button>
            </div>
            {data.active_jobs.length ? (
              <div className="activity-list">
                {data.active_jobs.map((job) => (
                  <button
                    key={job.job_id}
                    className="activity-row"
                    onClick={() => onNavigate(`/jobs/${job.job_id}`)}
                  >
                    <div>
                      <strong>{job.job_name || job.job_id}</strong>
                      <p>
                        {job.tool_name}
                        {job.plugin_section ? ` · ${job.plugin_section}` : ""}
                        {` · ${job.backend}`}
                      </p>
                    </div>
                    <div className="activity-meta">
                      <span className={`badge badge-${job.status.toLowerCase()}`}>{job.status}</span>
                      <small>{statusLabel(job)}</small>
                    </div>
                  </button>
                ))}
              </div>
            ) : (
              <div className="panel-empty">No active jobs right now.</div>
            )}
          </div>

          <div className="card dashboard-panel">
            <div className="panel-header">
              <div>
                <h3>Attention needed</h3>
                <p>Recent failures are surfaced here first.</p>
              </div>
            </div>
            {data.recent_failures.length ? (
              <div className="stack-list">
                {data.recent_failures.map((job) => (
                  <button
                    key={job.job_id}
                    className="stack-item"
                    onClick={() => onNavigate(`/jobs/${job.job_id}`)}
                  >
                    <div className="stack-item-top">
                      <strong>{job.job_name || job.job_id}</strong>
                      <span className="badge badge-failed">FAILED</span>
                    </div>
                    <p>
                      {job.tool_name} on {job.backend}
                    </p>
                    <small title={formatTimestamp(job.finished_at ?? job.created_at)}>
                      {statusLabel(job)}
                    </small>
                  </button>
                ))}
              </div>
            ) : (
              <div className="panel-empty panel-empty-calm">No failed jobs in the recent window.</div>
            )}
          </div>

          <div className="card dashboard-panel">
            <div className="panel-header">
              <div>
                <h3>Tool launchpad</h3>
                <p>Jump straight into the installed GUI workspaces.</p>
              </div>
            </div>
            {featuredLaunchpad.length ? (
              <div className="launchpad-grid">
                {featuredLaunchpad.map((item) => (
                  <button
                    key={item.path}
                    className="launchpad-card"
                    onClick={() => onNavigate(item.path)}
                  >
                    <span className="launchpad-kicker">Workspace</span>
                    <strong>{item.label}</strong>
                    <small>Open the tool-specific control panel.</small>
                  </button>
                ))}
              </div>
            ) : (
              <div className="panel-empty">
                No GUI extensions are registered yet. The jobs page is still available.
              </div>
            )}
          </div>

          <div className="card dashboard-panel dashboard-panel-wide">
            <div className="panel-header">
              <div>
                <h3>Recent runs</h3>
                <p>The latest activity across tools and backends.</p>
              </div>
            </div>
            <div className="timeline-list">
              {data.recent_jobs.map((job) => (
                <button
                  key={job.job_id}
                  className="timeline-row"
                  onClick={() => onNavigate(`/jobs/${job.job_id}`)}
                >
                  <div className="timeline-marker" />
                  <div className="timeline-copy">
                    <div className="timeline-top">
                      <strong>{job.job_name || job.job_id}</strong>
                      <span className={`badge badge-${job.status.toLowerCase()}`}>{job.status}</span>
                    </div>
                    <p>
                      {job.tool_name}
                      {job.plugin_section ? ` · ${job.plugin_section}` : ""}
                      {` · ${job.backend}`}
                    </p>
                  </div>
                  <small title={formatTimestamp(job.created_at)}>{formatRelativeTime(job.created_at)}</small>
                </button>
              ))}
            </div>
          </div>

          <div className="card dashboard-panel">
            <div className="panel-header">
              <div>
                <h3>Status mix</h3>
                <p>Where the current portfolio of jobs is sitting.</p>
              </div>
            </div>
            <div className="mix-list">
              {statusBreakdown.map(([label, value]) => (
                <div key={label} className="mix-row">
                  <div className="mix-label">
                    <span>{label}</span>
                    <small>{Math.round((value / totalStatus) * 100)}%</small>
                  </div>
                  <div className="mix-track">
                    <div
                      className={`mix-fill mix-fill-${label.toLowerCase()}`}
                      style={{ width: `${Math.max(12, (value / totalStatus) * 100)}%` }}
                    />
                  </div>
                  <strong>{value}</strong>
                </div>
              ))}
            </div>
          </div>

          <div className="card dashboard-panel">
            <div className="panel-header">
              <div>
                <h3>Backend mix</h3>
                <p>Where the workload is landing.</p>
              </div>
            </div>
            <div className="mix-list">
              {backendBreakdown.map(([label, value]) => (
                <div key={label} className="mix-row">
                  <div className="mix-label">
                    <span>{label}</span>
                    <small>{Math.round((value / totalBackend) * 100)}%</small>
                  </div>
                  <div className="mix-track">
                    <div
                      className="mix-fill mix-fill-neutral"
                      style={{ width: `${Math.max(12, (value / totalBackend) * 100)}%` }}
                    />
                  </div>
                  <strong>{value}</strong>
                </div>
              ))}
            </div>
          </div>

          <div className="card dashboard-panel">
            <div className="panel-header">
              <div>
                <h3>Tool activity</h3>
                <p>The busiest workflows in the recent registry view.</p>
              </div>
            </div>
            <div className="mix-list">
              {toolBreakdown.map(([label, value]) => (
                <div key={label} className="mix-row">
                  <div className="mix-label">
                    <span>{label}</span>
                    <small>{Math.round((value / totalTool) * 100)}%</small>
                  </div>
                  <div className="mix-track">
                    <div
                      className="mix-fill mix-fill-brand"
                      style={{ width: `${Math.max(12, (value / totalTool) * 100)}%` }}
                    />
                  </div>
                  <strong>{value}</strong>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
