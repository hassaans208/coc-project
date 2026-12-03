import { useAuth } from "@clerk/clerk-react";
import { useEffect, useState } from "react";
import { apiRequest } from "../../lib/api.ts";

interface DashboardData {
  recruits: { human: number; agent: number };
  tasksByStatus: Record<string, number>;
  latestEvents: { _id: string; action: string; reasoning: string; createdAt: string }[];
}

export default function DashboardPage() {
  const { getToken } = useAuth();
  const [data, setData] = useState<DashboardData | null>(null);

  useEffect(() => {
    apiRequest<DashboardData>("/api/dashboard", getToken).then(setData);
  }, []);

  if (!data) return <div className="p-6 text-slate-500">Loading…</div>;

  return (
    <div className="p-6 space-y-6">
      <h1 className="text-xl font-semibold">Dashboard</h1>

      <div className="flex gap-4">
        <div className="rounded border border-slate-800 px-4 py-3">
          <div className="text-2xl font-semibold">{data.recruits.human}</div>
          <div className="text-xs text-slate-500">Human recruits</div>
        </div>
        <div className="rounded border border-slate-800 px-4 py-3">
          <div className="text-2xl font-semibold">{data.recruits.agent}</div>
          <div className="text-xs text-slate-500">Agent recruits</div>
        </div>
        {Object.entries(data.tasksByStatus).map(([status, count]) => (
          <div key={status} className="rounded border border-slate-800 px-4 py-3">
            <div className="text-2xl font-semibold">{count}</div>
            <div className="text-xs text-slate-500">{status}</div>
          </div>
        ))}
      </div>

      <div>
        <h2 className="font-medium mb-2">Latest events</h2>
        <div className="space-y-1">
          {data.latestEvents.map((e) => (
            <div key={e._id} className="text-sm text-slate-400 border-b border-slate-900 py-1">
              <span className="text-slate-200">{e.action}</span> — {e.reasoning}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
