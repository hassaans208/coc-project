import { useAuth } from "@clerk/clerk-react";
import { useEffect, useState } from "react";
import { apiRequest } from "../../lib/api.ts";

interface DesignationRef {
  _id: string;
  title: string;
}

interface RecruitRow {
  _id: string;
  name: string;
  email: string;
  type: "HUMAN" | "AGENT";
  designation: DesignationRef | string;
  provider?: string;
  model?: string;
}

export default function RecruitsPage() {
  const { getToken } = useAuth();
  const [recruits, setRecruits] = useState<RecruitRow[]>([]);
  const [typeFilter, setTypeFilter] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const params = new URLSearchParams();
    if (typeFilter) params.set("type", typeFilter);
    setLoading(true);
    apiRequest<RecruitRow[]>(`/api/recruits?${params.toString()}`, getToken)
      .then(setRecruits)
      .finally(() => setLoading(false));
  }, [typeFilter]);

  return (
    <div className="p-6">
      <div className="flex items-center justify-between mb-4">
        <h1 className="text-xl font-semibold">Recruits</h1>
        <select
          className="rounded bg-slate-800 px-2 py-1.5 text-sm"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
        >
          <option value="">All types</option>
          <option value="HUMAN">Human</option>
          <option value="AGENT">Agent</option>
        </select>
      </div>

      {loading ? (
        <p className="text-slate-500">Loading…</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-slate-500 border-b border-slate-800">
              <th className="py-2">Name</th>
              <th>Email</th>
              <th>Type</th>
              <th>Designation</th>
              <th>Provider / Model</th>
            </tr>
          </thead>
          <tbody>
            {recruits.map((r) => (
              <tr key={r._id} className="border-b border-slate-900">
                <td className="py-2">{r.name}</td>
                <td className="text-slate-400">{r.email}</td>
                <td>{r.type}</td>
                <td>{typeof r.designation === "string" ? r.designation : r.designation.title}</td>
                <td className="text-slate-400">{r.type === "AGENT" ? `${r.provider ?? "—"} / ${r.model ?? "—"}` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
