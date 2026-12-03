import { useAuth } from "@clerk/clerk-react";
import { useEffect, useState } from "react";
import { apiRequest } from "../lib/api.ts";
import { useAppData } from "../context/AppDataContext.tsx";

interface PlaybookStepStatus {
  id: string;
  title: string;
  status: string;
  requiresApproval: boolean;
  dependsOn: string[];
  assigneeName: string | null;
  output: string | null;
  awaitingQuestion: string | null;
}

interface PlaybookStatus {
  parentTaskId: string;
  parentStatus: string;
  playbookName: string;
  steps: PlaybookStepStatus[];
}

const STATUS_STYLES: Record<string, string> = {
  PENDING: "text-slate-500",
  IN_PROGRESS: "text-blue-400",
  AWAITING_HUMAN: "text-amber-400",
  DONE: "text-emerald-400",
  REJECTED: "text-red-400",
};

function StepRow({ step }: { step: PlaybookStepStatus }) {
  return (
    <div className="border-b border-slate-800 py-2 last:border-0">
      <div className="flex items-center justify-between text-sm">
        <span className="font-medium">{step.title}</span>
        <span className={`text-xs uppercase tracking-wide ${STATUS_STYLES[step.status] ?? "text-slate-500"}`}>
          {step.status.replace("_", " ")}
          {step.requiresApproval ? " · needs approval" : ""}
        </span>
      </div>
      {step.assigneeName && <div className="text-xs text-slate-500">Assignee: {step.assigneeName}</div>}
      {step.awaitingQuestion && <div className="mt-1 text-xs text-amber-300">Asking: "{step.awaitingQuestion}"</div>}
      {step.output && <div className="mt-1 text-xs text-slate-400">{step.output}</div>}
    </div>
  );
}

export default function PlaybookPanel({ taskId }: { taskId: string }) {
  const { getToken } = useAuth();
  const { socket } = useAppData();
  const [status, setStatus] = useState<PlaybookStatus | null>(null);

  const refresh = () => {
    apiRequest<PlaybookStatus>(`/api/tasks/${taskId}/playbook`, getToken)
      .then(setStatus)
      .catch(() => {});
  };

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId]);

  useEffect(() => {
    if (!socket) return;
    const onUpdated = () => refresh();
    socket.on("task:updated", onUpdated);
    return () => {
      socket.off("task:updated", onUpdated);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socket, taskId]);

  if (!status) return null;

  return (
    <div className="max-w-lg rounded-lg border border-slate-800 bg-slate-900/60 p-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium">{status.playbookName}</h3>
        <span className={`text-xs uppercase tracking-wide ${STATUS_STYLES[status.parentStatus] ?? "text-slate-500"}`}>
          {status.parentStatus.replace("_", " ")}
        </span>
      </div>
      <div className="mt-2">
        {status.steps.map((step) => (
          <StepRow key={step.id} step={step} />
        ))}
      </div>
    </div>
  );
}
