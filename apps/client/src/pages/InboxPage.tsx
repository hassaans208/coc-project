import { useState } from "react";
import { useAppData } from "../context/AppDataContext.tsx";

export default function InboxPage() {
  const { myTasks, approve, reject, delegate, answerQuestion } = useAppData();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [delegateTarget, setDelegateTarget] = useState<Record<string, string>>({});
  const [answerDraft, setAnswerDraft] = useState<Record<string, string>>({});

  const run = async (taskId: string, fn: () => Promise<void>) => {
    setBusyId(taskId);
    try {
      await fn();
    } catch (err) {
      alert((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="h-[calc(100vh-49px)] overflow-y-auto p-6 space-y-4">
      <h1 className="text-xl font-semibold">My tasks</h1>
      {myTasks.length === 0 && <p className="text-slate-500">Nothing assigned to you right now.</p>}

      {myTasks.map((task) => (
        <div key={task._id} className="rounded border border-slate-800 p-4 space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="font-medium">{task.title}</h2>
            <span className="text-xs uppercase tracking-wide text-slate-500">{task.status}</span>
          </div>
          {task.parentTask && <p className="text-xs text-indigo-400">Playbook step: {task.playbookStepId}</p>}
          <p className="text-sm text-slate-400">{task.description}</p>
          {task.payload?.estimatedBudget !== undefined && (
            <p className="text-xs text-slate-500">
              Category: {task.payload.category} · Budget: ${task.payload.estimatedBudget}
            </p>
          )}

          {task.status === "AWAITING_HUMAN" && task.payload?.awaitingQuestion && (
            <div className="space-y-2 pt-2">
              <p className="text-sm text-amber-400">An agent is asking: "{task.payload.awaitingQuestion}"</p>
              <div className="flex items-center gap-2">
                <input
                  className="flex-1 rounded bg-slate-800 px-2 py-1.5 text-sm"
                  placeholder="Your answer"
                  value={answerDraft[task._id] ?? ""}
                  onChange={(e) => setAnswerDraft((prev) => ({ ...prev, [task._id]: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && answerDraft[task._id]) {
                      run(task._id, () => answerQuestion(task._id, answerDraft[task._id]));
                    }
                  }}
                />
                <button
                  className="rounded bg-emerald-600 px-3 py-1.5 text-sm disabled:opacity-50"
                  disabled={busyId === task._id || !answerDraft[task._id]}
                  onClick={() => run(task._id, () => answerQuestion(task._id, answerDraft[task._id]))}
                >
                  Submit answer
                </button>
              </div>
            </div>
          )}

          {task.status === "AWAITING_HUMAN" && !task.payload?.awaitingQuestion && (
            <div className="flex flex-wrap items-center gap-2 pt-2">
              <button
                className="rounded bg-emerald-600 px-3 py-1.5 text-sm disabled:opacity-50"
                disabled={busyId === task._id}
                onClick={() => run(task._id, () => approve(task._id, "Approved"))}
              >
                Approve
              </button>
              <button
                className="rounded bg-red-600 px-3 py-1.5 text-sm disabled:opacity-50"
                disabled={busyId === task._id}
                onClick={() => run(task._id, () => reject(task._id, "Rejected"))}
              >
                Reject
              </button>
              {!task.parentTask && (
                <>
                  <input
                    className="rounded bg-slate-800 px-2 py-1.5 text-sm w-56"
                    placeholder="Designation ID to delegate to"
                    value={delegateTarget[task._id] ?? ""}
                    onChange={(e) => setDelegateTarget((prev) => ({ ...prev, [task._id]: e.target.value }))}
                  />
                  <button
                    className="rounded bg-indigo-600 px-3 py-1.5 text-sm disabled:opacity-50"
                    disabled={busyId === task._id || !delegateTarget[task._id]}
                    onClick={() => run(task._id, () => delegate(task._id, delegateTarget[task._id], "Delegated"))}
                  >
                    Delegate
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
