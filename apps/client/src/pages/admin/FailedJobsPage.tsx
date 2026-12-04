import { useAuth } from "@clerk/clerk-react";
import { useEffect, useState } from "react";
import { apiRequest } from "../../lib/api.ts";

interface FailedJob {
  id: string;
  name: string;
  taskId: string;
  failedReason: string | null;
  attemptsMade: number;
  timestamp: number;
}

export default function FailedJobsPage() {
  const { getToken } = useAuth();
  const [jobs, setJobs] = useState<FailedJob[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const refresh = () => apiRequest<FailedJob[]>("/api/jobs/failed", getToken).then(setJobs);

  useEffect(() => {
    refresh();
  }, []);

  const handleRetry = async (id: string) => {
    setBusyId(id);
    try {
      await apiRequest(`/api/jobs/${id}/retry`, getToken, { method: "POST" });
      await refresh();
    } catch (err) {
      alert((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleDiscard = async (id: string) => {
    if (!confirm("Discard this job? It will not be retried.")) return;
    setBusyId(id);
    try {
      await apiRequest(`/api/jobs/${id}/discard`, getToken, { method: "POST" });
      await refresh();
    } catch (err) {
      alert((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="p-6 space-y-6">
      <h1 className="text-xl font-semibold">Failed jobs</h1>

      {jobs.length === 0 ? (
        <p className="text-sm text-slate-500">No failed jobs — everything's running cleanly.</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-slate-500 border-b border-slate-800">
              <th className="py-2">Hop</th>
              <th>Task</th>
              <th>Failed at</th>
              <th>Attempts</th>
              <th>Error</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {jobs.map((job) => (
              <tr key={job.id} className="border-b border-slate-900 align-top">
                <td className="py-2">{job.name}</td>
                <td className="text-slate-400">{job.taskId.slice(0, 8)}</td>
                <td className="text-slate-400">{new Date(job.timestamp).toLocaleString()}</td>
                <td>{job.attemptsMade}</td>
                <td className="text-red-400 max-w-md">{job.failedReason ?? "—"}</td>
                <td className="whitespace-nowrap">
                  <button
                    className="text-emerald-400 text-xs disabled:opacity-30 mr-3"
                    disabled={busyId === job.id}
                    onClick={() => handleRetry(job.id)}
                  >
                    Retry
                  </button>
                  <button className="text-red-400 text-xs disabled:opacity-30" disabled={busyId === job.id} onClick={() => handleDiscard(job.id)}>
                    Discard
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
