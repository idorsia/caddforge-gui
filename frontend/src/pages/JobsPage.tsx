import React, { useCallback, useEffect, useState } from "react";
import { apiDelete, apiGet, apiPost, JobSummary } from "../lib/api";

type JobsResponse = {
  items: JobSummary[];
  total: number;
  limit?: number;
  offset?: number;
};

const PAGE_SIZE_OPTIONS = [50, 100, 200];

export const JobsPage: React.FC<{ onSelectJob: (id: string) => void }> = ({
  onSelectJob,
}) => {
  const [jobs, setJobs] = useState<JobSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(100);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<string>("all");
  const [deleteTarget, setDeleteTarget] = useState<JobSummary | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [refreshingStatus, setRefreshingStatus] = useState(false);

  const fetchJobs = useCallback(
    async (targetPage = page) => {
      const query = new URLSearchParams();
      query.set("limit", String(pageSize));
      query.set("offset", String(targetPage * pageSize));
      if (status !== "all") {
        query.append("status", status);
      }
      const trimmedSearch = search.trim();
      if (trimmedSearch) {
        query.set("search", trimmedSearch);
      }

      setIsLoading(true);
      try {
        const res = await apiGet<JobsResponse>(`/api/v1/jobs?${query.toString()}`);
        if (res.total > 0 && res.items.length === 0 && targetPage > 0) {
          setPage(Math.max(0, Math.ceil(res.total / pageSize) - 1));
          return;
        }
        setJobs(res.items);
        setTotal(res.total);
      } catch {
        setJobs([]);
        setTotal(0);
      } finally {
        setIsLoading(false);
      }
    },
    [page, pageSize, search, status],
  );

  useEffect(() => {
    fetchJobs(page);
  }, [fetchJobs, page]);

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const displayStart = total === 0 ? 0 : page * pageSize + 1;
  const displayEnd = total === 0 ? 0 : Math.min(total, page * pageSize + jobs.length);

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiDelete(`/api/v1/jobs/${deleteTarget.job_id}`);
      const nextTotal = Math.max(0, total - 1);
      const lastPage = Math.max(0, Math.ceil(nextTotal / pageSize) - 1);
      if (page > lastPage) {
        setPage(lastPage);
      } else {
        await fetchJobs(page);
      }
    } finally {
      setDeleteTarget(null);
    }
  };

  const refreshActiveStatuses = async () => {
    setRefreshingStatus(true);
    try {
      await apiPost("/api/v1/jobs/refresh-status?only_active=true");
      await fetchJobs(page);
    } finally {
      setRefreshingStatus(false);
    }
  };

  return (
    <section className="page">
      <header className="page-header">
        <div>
          <h1>Jobs</h1>
          <p>Filter and inspect run history.</p>
        </div>
      </header>
      <div className="toolbar">
        <input
          type="search"
          placeholder="Search jobs, tools, backends..."
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(0);
          }}
        />
        <select
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(0);
          }}
        >
          <option value="all">All statuses</option>
          <option value="PENDING">PENDING</option>
          <option value="RUNNING">RUNNING</option>
          <option value="COMPLETED">COMPLETED</option>
          <option value="FAILED">FAILED</option>
          <option value="CANCELLED">CANCELLED</option>
        </select>
        <button className="primary" onClick={() => fetchJobs()}>
          {isLoading ? "Loading..." : "Refresh"}
        </button>
        <button
          className="secondary status-refresh-button"
          onClick={refreshActiveStatuses}
          disabled={refreshingStatus}
        >
          {refreshingStatus ? "Refreshing Status..." : "Refresh Running/Pending"}
        </button>
      </div>
      <div className="pagination-bar pagination-bar-top">
        <span>
          Showing {displayStart}-{displayEnd} of {total} jobs
        </span>
        <label>
          Rows
          <select
            value={pageSize}
            onChange={(event) => {
              setPageSize(Number(event.target.value));
              setPage(0);
            }}
          >
            {PAGE_SIZE_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="table">
        <div className="table-header">
          <span>Job</span>
          <span>Job Name</span>
          <span>Tool</span>
          <span>Plugin</span>
          <span>Status</span>
          <span>Backend</span>
          <span>Created</span>
          <span>Actions</span>
        </div>
        {jobs.map((job) => (
          <div key={job.job_id} className="table-row">
            <button className="row-link" onClick={() => onSelectJob(job.job_id)}>
              <span>{job.job_id}</span>
              <span>{job.job_name || "N/A"}</span>
              <span>{job.tool_name}</span>
              <span>{job.plugin_section ?? "—"}</span>
              <span className={`badge badge-${job.status.toLowerCase()}`}>
                {job.status}
              </span>
              <span>{job.backend}</span>
              <span>{new Date(job.created_at).toLocaleString()}</span>
            </button>
            <button
              className="delete-button"
              type="button"
              onClick={() => setDeleteTarget(job)}
              aria-label={`Delete job ${job.job_id}`}
            >
              🗑
            </button>
          </div>
        ))}
      </div>
      {jobs.length === 0 && (
        <div className="empty-state">
          {isLoading ? "Loading jobs..." : "No jobs match the current filters."}
        </div>
      )}
      <div className="pagination-bar">
        <button
          className="secondary"
          type="button"
          onClick={() => setPage((current) => Math.max(0, current - 1))}
          disabled={page === 0 || isLoading}
        >
          Previous
        </button>
        <span>
          Page {Math.min(page + 1, pageCount)} of {pageCount}
        </span>
        <button
          className="secondary"
          type="button"
          onClick={() => setPage((current) => Math.min(pageCount - 1, current + 1))}
          disabled={page >= pageCount - 1 || isLoading}
        >
          Next
        </button>
      </div>
      {deleteTarget && (
        <div className="modal-backdrop" onClick={() => setDeleteTarget(null)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-header">
              <strong>Delete job {deleteTarget.job_id}?</strong>
              <button className="modal-close" onClick={() => setDeleteTarget(null)}>
                Cancel
              </button>
            </div>
            <div className="modal-body">
              <p>This will permanently remove the job and its run directory.</p>
              <div className="modal-actions">
                <button className="delete-confirm" onClick={confirmDelete}>
                  Delete
                </button>
                <button className="secondary" onClick={() => setDeleteTarget(null)}>
                  Keep
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
