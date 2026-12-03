import { useAuth } from "@clerk/clerk-react";
import { useEffect, useState } from "react";
import { apiRequest } from "../../lib/api.ts";

interface CredentialRow {
  id: string;
  label: string;
  provider: string;
  last4: string;
  createdAt: string;
  agentsUsing: number;
}

export default function CredentialsPage() {
  const { getToken } = useAuth();
  const [credentials, setCredentials] = useState<CredentialRow[]>([]);
  const [label, setLabel] = useState("");
  const [provider, setProvider] = useState("google");
  const [apiKey, setApiKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const refresh = () => apiRequest<CredentialRow[]>("/api/credentials", getToken).then(setCredentials);

  useEffect(() => {
    refresh();
  }, []);

  const handleAdd = async () => {
    setError(null);
    setSubmitting(true);
    try {
      await apiRequest("/api/credentials", getToken, {
        method: "POST",
        body: JSON.stringify({ label, provider, apiKey }),
      });
      setLabel("");
      setApiKey("");
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiRequest(`/api/credentials/${id}`, getToken, { method: "DELETE" });
      await refresh();
    } catch (err) {
      alert((err as Error).message);
    }
  };

  return (
    <div className="p-6 space-y-6">
      <h1 className="text-xl font-semibold">Credentials</h1>

      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-slate-500 border-b border-slate-800">
            <th className="py-2">Label</th>
            <th>Provider</th>
            <th>Key</th>
            <th>Created</th>
            <th>Agents using</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {credentials.map((c) => (
            <tr key={c.id} className="border-b border-slate-900">
              <td className="py-2">{c.label}</td>
              <td>{c.provider}</td>
              <td className="text-slate-400">••••{c.last4}</td>
              <td className="text-slate-400">{new Date(c.createdAt).toLocaleDateString()}</td>
              <td>{c.agentsUsing}</td>
              <td>
                <button
                  className="text-red-400 text-xs disabled:opacity-30"
                  disabled={c.agentsUsing > 0}
                  title={c.agentsUsing > 0 ? "In use by agents — cannot delete" : "Delete"}
                  onClick={() => handleDelete(c.id)}
                >
                  Delete
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="max-w-md space-y-2 border-t border-slate-800 pt-4">
        <h2 className="font-medium">Add credential</h2>
        <input className="w-full rounded bg-slate-800 px-3 py-2 text-sm" placeholder="Label" value={label} onChange={(e) => setLabel(e.target.value)} />
        <input className="w-full rounded bg-slate-800 px-3 py-2 text-sm" placeholder="Provider (e.g. google)" value={provider} onChange={(e) => setProvider(e.target.value)} />
        <input
          className="w-full rounded bg-slate-800 px-3 py-2 text-sm"
          placeholder="API key"
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
        />
        {error && <p className="text-sm text-red-400">{error}</p>}
        <button
          className="rounded bg-emerald-600 px-4 py-2 text-sm font-medium disabled:opacity-50"
          onClick={handleAdd}
          disabled={submitting || !label || !apiKey}
        >
          {submitting ? "Validating…" : "Add"}
        </button>
      </div>
    </div>
  );
}
