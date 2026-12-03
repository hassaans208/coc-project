import { useAuth } from "@clerk/clerk-react";
import { useEffect, useState } from "react";
import { apiRequest } from "../../lib/api.ts";

interface Designation {
  _id: string;
  title: string;
}

interface ContractForm {
  mission: string;
  responsibilitiesJson: string;
  outOfScope: string;
  inputs: string;
  deliverablesJson: string;
  allowedTools: string;
  maxBudget: string;
  canDecide: string;
  escalateWhen: string;
  askWhen: string;
  definitionOfDone: string;
  style: string;
  examplesJson: string;
}

interface ContractVersion {
  version: number;
  updatedAt: string;
  mission: string;
  responsibilities: { what: string; how: string }[];
  outOfScope: string[];
  inputs: string[];
  deliverables: { name: string; description: string; outputSchema: unknown }[];
  allowedTools: string[];
  authority: { maxBudget: number; canDecide: string[] };
  escalateWhen: string[];
  askWhen: string[];
  definitionOfDone: string[];
  style: string;
  examples: { input: string; goodOutput: string; badOutput: string; why: string }[];
}

const BLANK_FORM: ContractForm = {
  mission: "",
  responsibilitiesJson: "[]",
  outOfScope: "",
  inputs: "",
  deliverablesJson: "[]",
  allowedTools: "",
  maxBudget: "0",
  canDecide: "",
  escalateWhen: "",
  askWhen: "",
  definitionOfDone: "",
  style: "",
  examplesJson: "[]",
};

function linesToList(text: string): string[] {
  return text
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

function versionToForm(v: ContractVersion): ContractForm {
  return {
    mission: v.mission,
    responsibilitiesJson: JSON.stringify(v.responsibilities, null, 2),
    outOfScope: v.outOfScope.join("\n"),
    inputs: v.inputs.join("\n"),
    deliverablesJson: JSON.stringify(v.deliverables, null, 2),
    allowedTools: v.allowedTools.join("\n"),
    maxBudget: String(v.authority.maxBudget),
    canDecide: v.authority.canDecide.join("\n"),
    escalateWhen: v.escalateWhen.join("\n"),
    askWhen: v.askWhen.join("\n"),
    definitionOfDone: v.definitionOfDone.join("\n"),
    style: v.style,
    examplesJson: JSON.stringify(v.examples, null, 2),
  };
}

/** Throws with a readable message if a JSON field doesn't parse — surfaced inline rather than a generic request failure. */
function formToContract(form: ContractForm) {
  let responsibilities, deliverables, examples;
  try {
    responsibilities = JSON.parse(form.responsibilitiesJson);
  } catch {
    throw new Error("Responsibilities is not valid JSON");
  }
  try {
    deliverables = JSON.parse(form.deliverablesJson);
  } catch {
    throw new Error("Deliverables is not valid JSON");
  }
  try {
    examples = JSON.parse(form.examplesJson);
  } catch {
    throw new Error("Examples is not valid JSON");
  }

  const maxBudget = Number(form.maxBudget);
  if (!Number.isFinite(maxBudget)) throw new Error("Max budget must be a number");

  return {
    mission: form.mission,
    responsibilities,
    outOfScope: linesToList(form.outOfScope),
    inputs: linesToList(form.inputs),
    deliverables,
    allowedTools: linesToList(form.allowedTools),
    authority: { maxBudget, canDecide: linesToList(form.canDecide) },
    escalateWhen: linesToList(form.escalateWhen),
    askWhen: linesToList(form.askWhen),
    definitionOfDone: linesToList(form.definitionOfDone),
    style: form.style,
    examples,
  };
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs uppercase tracking-wide text-slate-500">{label}</span>
      {children}
    </label>
  );
}

const inputClass = "w-full rounded bg-slate-800 px-2 py-1.5 text-sm outline-none";
const textareaClass = `${inputClass} font-mono text-xs`;

export default function ContractsPage() {
  const { getToken } = useAuth();
  const [designations, setDesignations] = useState<Designation[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [versions, setVersions] = useState<ContractVersion[]>([]);
  const [form, setForm] = useState<ContractForm>(BLANK_FORM);
  const [editingVersion, setEditingVersion] = useState<number | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [previewing, setPreviewing] = useState(false);

  useEffect(() => {
    apiRequest<Designation[]>("/api/org/designations", getToken).then((rows) => {
      setDesignations(rows);
      if (rows.length > 0) setSelectedId(rows[0]._id);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selectedId) return;
    setPreview(null);
    setPreviewError(null);
    setSaveError(null);
    apiRequest<ContractVersion[]>(`/api/role-contracts/${selectedId}/versions`, getToken).then((rows) => {
      setVersions(rows);
      if (rows.length > 0) {
        setForm(versionToForm(rows[0]));
        setEditingVersion(rows[0].version);
      } else {
        setForm(BLANK_FORM);
        setEditingVersion(null);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  const loadVersion = (v: ContractVersion) => {
    setForm(versionToForm(v));
    setEditingVersion(v.version);
    setPreview(null);
    setPreviewError(null);
  };

  const refreshPreview = async () => {
    setPreviewing(true);
    setPreviewError(null);
    try {
      const contract = formToContract(form);
      const result = await apiRequest<{ prompt: string }>(`/api/role-contracts/${selectedId}/preview`, getToken, {
        method: "POST",
        body: JSON.stringify(contract),
      });
      setPreview(result.prompt);
    } catch (err) {
      setPreviewError((err as Error).message);
    } finally {
      setPreviewing(false);
    }
  };

  const saveNewVersion = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      const contract = formToContract(form);
      const created = await apiRequest<ContractVersion>(`/api/role-contracts/${selectedId}/versions`, getToken, {
        method: "POST",
        body: JSON.stringify(contract),
      });
      setVersions((prev) => [created, ...prev]);
      setEditingVersion(created.version);
    } catch (err) {
      setSaveError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const latestVersion = versions[0]?.version ?? 0;

  return (
    <div className="flex h-[calc(100vh-97px)]">
      <div className="w-56 border-r border-slate-800 overflow-y-auto">
        {designations.map((d) => (
          <button
            key={d._id}
            onClick={() => setSelectedId(d._id)}
            className={`block w-full text-left px-4 py-2 text-sm ${
              d._id === selectedId ? "bg-slate-800 text-white" : "text-slate-400 hover:text-white"
            }`}
          >
            {d.title}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-6 space-y-4">
        {editingVersion !== null && editingVersion !== latestVersion && (
          <div className="rounded border border-amber-700 bg-amber-950/40 px-3 py-2 text-sm text-amber-300">
            Viewing version {editingVersion} (older than the active version {latestVersion}). Saving will create version{" "}
            {latestVersion + 1}, not overwrite history.
          </div>
        )}

        <Field label="Mission">
          <input className={inputClass} value={form.mission} onChange={(e) => setForm({ ...form, mission: e.target.value })} />
        </Field>

        <Field label="Responsibilities (JSON array of { what, how })">
          <textarea
            className={textareaClass}
            rows={5}
            value={form.responsibilitiesJson}
            onChange={(e) => setForm({ ...form, responsibilitiesJson: e.target.value })}
          />
        </Field>

        <Field label="Out of scope (one per line)">
          <textarea className={inputClass} rows={3} value={form.outOfScope} onChange={(e) => setForm({ ...form, outOfScope: e.target.value })} />
        </Field>

        <Field label="Inputs needed (one per line)">
          <textarea className={inputClass} rows={2} value={form.inputs} onChange={(e) => setForm({ ...form, inputs: e.target.value })} />
        </Field>

        <Field label="Deliverables (JSON array of { name, description, outputSchema })">
          <textarea
            className={textareaClass}
            rows={5}
            value={form.deliverablesJson}
            onChange={(e) => setForm({ ...form, deliverablesJson: e.target.value })}
          />
        </Field>

        <Field label="Allowed tools (one per line)">
          <textarea
            className={inputClass}
            rows={2}
            value={form.allowedTools}
            onChange={(e) => setForm({ ...form, allowedTools: e.target.value })}
          />
        </Field>

        <div className="grid grid-cols-2 gap-4">
          <Field label="Max budget">
            <input
              className={inputClass}
              type="number"
              value={form.maxBudget}
              onChange={(e) => setForm({ ...form, maxBudget: e.target.value })}
            />
          </Field>
          <Field label="Categories it can decide (one per line)">
            <textarea
              className={inputClass}
              rows={2}
              value={form.canDecide}
              onChange={(e) => setForm({ ...form, canDecide: e.target.value })}
            />
          </Field>
        </div>

        <Field label="Escalate when (one per line)">
          <textarea
            className={inputClass}
            rows={2}
            value={form.escalateWhen}
            onChange={(e) => setForm({ ...form, escalateWhen: e.target.value })}
          />
        </Field>

        <Field label="Ask requester when (one per line)">
          <textarea className={inputClass} rows={2} value={form.askWhen} onChange={(e) => setForm({ ...form, askWhen: e.target.value })} />
        </Field>

        <Field label="Definition of done (one per line)">
          <textarea
            className={inputClass}
            rows={2}
            value={form.definitionOfDone}
            onChange={(e) => setForm({ ...form, definitionOfDone: e.target.value })}
          />
        </Field>

        <Field label="Style">
          <input className={inputClass} value={form.style} onChange={(e) => setForm({ ...form, style: e.target.value })} />
        </Field>

        <Field label="Examples (JSON array of { input, goodOutput, badOutput, why })">
          <textarea
            className={textareaClass}
            rows={5}
            value={form.examplesJson}
            onChange={(e) => setForm({ ...form, examplesJson: e.target.value })}
          />
        </Field>

        <div className="flex items-center gap-3 pt-2">
          <button
            className="rounded bg-slate-700 px-3 py-1.5 text-sm disabled:opacity-50"
            disabled={previewing || !selectedId}
            onClick={refreshPreview}
          >
            Refresh preview
          </button>
          <button
            className="rounded bg-emerald-600 px-3 py-1.5 text-sm disabled:opacity-50"
            disabled={saving || !selectedId}
            onClick={saveNewVersion}
          >
            Save as version {latestVersion + 1}
          </button>
          {saveError && <span className="text-sm text-red-400">{saveError}</span>}
        </div>

        {previewError && <div className="text-sm text-red-400">{previewError}</div>}
        {preview && (
          <div>
            <h3 className="text-xs uppercase tracking-wide text-slate-500 mb-1">Compiled system prompt preview</h3>
            <pre className="whitespace-pre-wrap rounded border border-slate-800 bg-slate-900 p-3 text-xs text-slate-300">{preview}</pre>
          </div>
        )}
      </div>

      <div className="w-64 border-l border-slate-800 overflow-y-auto p-4 space-y-2">
        <h3 className="text-xs uppercase tracking-wide text-slate-500">Version history</h3>
        {versions.length === 0 && <p className="text-sm text-slate-500">No contract yet — fill in the form and save version 1.</p>}
        {versions.map((v) => (
          <button
            key={v.version}
            onClick={() => loadVersion(v)}
            className={`block w-full text-left rounded px-2 py-1.5 text-sm ${
              v.version === editingVersion ? "bg-slate-800 text-white" : "text-slate-400 hover:text-white"
            }`}
          >
            <div>
              v{v.version} {v.version === latestVersion && <span className="text-emerald-400">(active)</span>}
            </div>
            <div className="text-xs text-slate-500">{new Date(v.updatedAt).toLocaleString()}</div>
          </button>
        ))}
      </div>
    </div>
  );
}
