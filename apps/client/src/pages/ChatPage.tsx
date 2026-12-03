import { useState } from "react";
import { useAppData } from "../context/AppDataContext.tsx";
import PlaybookPanel from "../components/PlaybookPanel.tsx";

interface LocalMessage {
  id: string;
  role: "user" | "system";
  text: string;
  playbookTaskId?: string;
}

const ACTION_LABELS: Record<string, string> = {
  CREATED: "created",
  ROUTED: "sent to",
  ESCALATED: "escalated to",
  DELEGATED: "delegated to",
  DECIDED: "decided",
  APPROVED: "approved, returned to",
  REJECTED: "rejected",
  ASKED: "asked",
  ANSWERED: "answered, returned to",
  BLOCKED: "blocked a tool call for",
};

export default function ChatPage() {
  const { events, recruitName, createTask } = useAppData();
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<LocalMessage[]>([]);
  const [sending, setSending] = useState(false);

  const handleSend = async () => {
    const text = draft.trim();
    if (!text) return;
    setSending(true);
    setMessages((prev) => [...prev, { id: crypto.randomUUID(), role: "user", text }]);
    setDraft("");

    const result = await createTask(text, text);
    setMessages((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        role: "system",
        text: result.ok
          ? result.playbookId
            ? "Task created — this matches a playbook, running it step by step…"
            : "Task created — routing through the chain of command…"
          : `Failed: ${result.error}`,
        playbookTaskId: result.ok && result.playbookId ? result.taskId : undefined,
      },
    ]);
    setSending(false);
  };

  return (
    <div className="flex h-[calc(100vh-49px)] flex-col">
      <div className="flex-1 overflow-y-auto p-4 space-y-2">
        {messages.map((m) => (
          <div key={m.id}>
            <div className={`max-w-lg rounded-lg px-3 py-2 text-sm ${m.role === "user" ? "ml-auto bg-blue-600" : "bg-slate-800"}`}>
              {m.text}
            </div>
            {m.playbookTaskId && (
              <div className="mt-2">
                <PlaybookPanel taskId={m.playbookTaskId} />
              </div>
            )}
          </div>
        ))}

        {events.length > 0 && (
          <div className="pt-4 text-xs uppercase tracking-wide text-slate-500">Live routing updates</div>
        )}
        {events.map((e) => (
          <div key={e._id} className="max-w-lg rounded-lg bg-slate-800/60 px-3 py-2 text-sm text-slate-300">
            <span className="font-medium">{recruitName(e.from)}</span> {ACTION_LABELS[e.action] ?? e.action.toLowerCase()}{" "}
            <span className="font-medium">{recruitName(e.to)}</span>
            {e.reasoning && <div className="mt-1 text-slate-400">{e.reasoning}</div>}
          </div>
        ))}
      </div>

      <div className="border-t border-slate-800 p-4 flex gap-2">
        <input
          className="flex-1 rounded bg-slate-800 px-3 py-2 text-sm outline-none"
          placeholder='Describe a task, e.g. "Run a $5,000 product launch campaign"'
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && handleSend()}
          disabled={sending}
        />
        <button
          className="rounded bg-blue-600 px-4 py-2 text-sm font-medium disabled:opacity-50"
          onClick={handleSend}
          disabled={sending || !draft.trim()}
        >
          Send
        </button>
      </div>
    </div>
  );
}
