import { useAuth } from "@clerk/clerk-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiRequest } from "../../lib/api.ts";

interface Designation {
  _id: string;
  title: string;
}

interface CredentialRow {
  id: string;
  label: string;
  provider: string;
  last4: string;
}

type KeySource = "server" | "existing" | "new";

export default function AddRecruitPage() {
  const { getToken } = useAuth();
  const navigate = useNavigate();

  const [designations, setDesignations] = useState<Designation[]>([]);
  const [credentials, setCredentials] = useState<CredentialRow[]>([]);
  const [type, setType] = useState<"HUMAN" | "AGENT">("HUMAN");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [designationId, setDesignationId] = useState("");
  const [phone, setPhone] = useState("");
  const [provider, setProvider] = useState("google");
  const [model, setModel] = useState("");
  const [personaPrompt, setPersonaPrompt] = useState("");
  const [keySource, setKeySource] = useState<KeySource>("server");
  const [credentialId, setCredentialId] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [newApiKey, setNewApiKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    apiRequest<Designation[]>("/api/org/designations", getToken).then(setDesignations);
    apiRequest<CredentialRow[]>("/api/credentials", getToken).then(setCredentials);
  }, []);

  const handleSubmit = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const body =
        type === "HUMAN"
          ? { type, name, email, designationId, phone: phone || undefined }
          : {
              type,
              name,
              email,
              designationId,
              provider,
              model,
              personaPrompt: personaPrompt || undefined,
              key:
                keySource === "server"
                  ? { keySource: "server" }
                  : keySource === "existing"
                    ? { keySource: "existing", credentialId }
                    : { keySource: "new", label: newLabel, apiKey: newApiKey },
            };

      await apiRequest("/api/recruits", getToken, { method: "POST", body: JSON.stringify(body) });
      navigate("/admin/recruits");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="p-6 max-w-xl space-y-4">
      <h1 className="text-xl font-semibold">Add recruit</h1>

      <div className="flex gap-2">
        <button
          className={`rounded px-3 py-1.5 text-sm ${type === "HUMAN" ? "bg-blue-600" : "bg-slate-800"}`}
          onClick={() => setType("HUMAN")}
        >
          Human
        </button>
        <button
          className={`rounded px-3 py-1.5 text-sm ${type === "AGENT" ? "bg-blue-600" : "bg-slate-800"}`}
          onClick={() => setType("AGENT")}
        >
          Agent
        </button>
      </div>

      <div className="space-y-2">
        <input className="w-full rounded bg-slate-800 px-3 py-2 text-sm" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
        <input className="w-full rounded bg-slate-800 px-3 py-2 text-sm" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <select className="w-full rounded bg-slate-800 px-3 py-2 text-sm" value={designationId} onChange={(e) => setDesignationId(e.target.value)}>
          <option value="">Select designation…</option>
          {designations.map((d) => (
            <option key={d._id} value={d._id}>
              {d.title}
            </option>
          ))}
        </select>

        {type === "HUMAN" && (
          <input className="w-full rounded bg-slate-800 px-3 py-2 text-sm" placeholder="Phone (optional)" value={phone} onChange={(e) => setPhone(e.target.value)} />
        )}

        {type === "AGENT" && (
          <>
            <input className="w-full rounded bg-slate-800 px-3 py-2 text-sm" placeholder="Provider (e.g. google)" value={provider} onChange={(e) => setProvider(e.target.value)} />
            <input className="w-full rounded bg-slate-800 px-3 py-2 text-sm" placeholder="Model (e.g. gemini-3.5-flash-lite)" value={model} onChange={(e) => setModel(e.target.value)} />
            <textarea className="w-full rounded bg-slate-800 px-3 py-2 text-sm" placeholder="Persona prompt (optional)" value={personaPrompt} onChange={(e) => setPersonaPrompt(e.target.value)} />

            <div className="pt-2">
              <p className="text-xs uppercase tracking-wide text-slate-500 mb-1">API key source</p>
              <div className="flex gap-2 mb-2">
                {(["server", "existing", "new"] as KeySource[]).map((k) => (
                  <button
                    key={k}
                    className={`rounded px-3 py-1.5 text-sm ${keySource === k ? "bg-indigo-600" : "bg-slate-800"}`}
                    onClick={() => setKeySource(k)}
                  >
                    {k === "server" ? "Use server key" : k === "existing" ? "Saved credential" : "New credential"}
                  </button>
                ))}
              </div>

              {keySource === "existing" && (
                <select className="w-full rounded bg-slate-800 px-3 py-2 text-sm" value={credentialId} onChange={(e) => setCredentialId(e.target.value)}>
                  <option value="">Select credential…</option>
                  {credentials.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label} ({c.provider}, ••{c.last4})
                    </option>
                  ))}
                </select>
              )}

              {keySource === "new" && (
                <div className="space-y-2">
                  <input className="w-full rounded bg-slate-800 px-3 py-2 text-sm" placeholder="Credential label" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} />
                  <input
                    className="w-full rounded bg-slate-800 px-3 py-2 text-sm"
                    placeholder="API key"
                    type="password"
                    value={newApiKey}
                    onChange={(e) => setNewApiKey(e.target.value)}
                  />
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {error && <p className="text-sm text-red-400">{error}</p>}

      <button
        className="rounded bg-emerald-600 px-4 py-2 text-sm font-medium disabled:opacity-50"
        onClick={handleSubmit}
        disabled={submitting || !name || !email || !designationId}
      >
        {submitting ? "Creating…" : "Create recruit"}
      </button>
    </div>
  );
}
