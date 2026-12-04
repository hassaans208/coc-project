import { useAuth, useOrganization } from "@clerk/clerk-react";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Socket } from "socket.io-client";
import { apiRequest } from "../lib/api.ts";
import { getSocket } from "../lib/socket.ts";

export interface RecruitSummary {
  _id: string;
  name: string;
  type: "HUMAN" | "AGENT";
}

export interface TaskRecord {
  _id: string;
  title: string;
  description: string;
  status: string;
  currentAssignee: string | null;
  createdBy: string;
  hops: number;
  payload?: { category?: string; estimatedBudget?: number; summary?: string; output?: string; awaitingQuestion?: string };
  parentTask?: string | null;
  playbookId?: string | null;
  playbookStepId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TaskEventRecord {
  _id: string;
  task: string;
  action: string;
  from: string | null;
  to: string | null;
  reasoning: string;
  createdAt: string;
}

interface AppDataValue {
  socket: Socket | null;
  recruits: Map<string, RecruitSummary>;
  recruitName: (id: string | null | undefined) => string;
  events: TaskEventRecord[];
  myTasks: TaskRecord[];
  /** Latest task:updated payload per task id — lets a UI that got an early, pre-routing ack (e.g. a queued classify job not having run yet) pick up fields like playbookId once they're known, without a full task-list refresh. */
  taskUpdatesById: Map<string, TaskRecord>;
  refreshMyTasks: () => Promise<void>;
  createTask: (title: string, description: string) => Promise<{ ok: boolean; taskId?: string; playbookId?: string | null; error?: string }>;
  approve: (taskId: string, reasoning: string) => Promise<void>;
  reject: (taskId: string, reasoning: string) => Promise<void>;
  delegate: (taskId: string, targetDesignationId: string, reasoning: string) => Promise<void>;
  answerQuestion: (taskId: string, answer: string) => Promise<void>;
}

const AppDataContext = createContext<AppDataValue | null>(null);

export function AppDataProvider({ children }: { children: ReactNode }) {
  const { getToken } = useAuth();
  const { organization } = useOrganization();
  const [socket, setSocket] = useState<Socket | null>(null);
  const [recruits, setRecruits] = useState<Map<string, RecruitSummary>>(new Map());
  const [events, setEvents] = useState<TaskEventRecord[]>([]);
  const [myTasks, setMyTasks] = useState<TaskRecord[]>([]);
  const [taskUpdatesById, setTaskUpdatesById] = useState<Map<string, TaskRecord>>(new Map());
  const tokenRef = useRef<() => Promise<string | null>>(async () => null);

  tokenRef.current = async () => getToken();

  const refreshMyTasks = async () => {
    const tasks = await apiRequest<TaskRecord[]>("/api/tasks?mine=true", tokenRef.current);
    setMyTasks(tasks);
  };

  useEffect(() => {
    let active = true;

    // Switching the active org (via <OrganizationSwitcher />) means a fresh
    // token with a new org_id claim — reconnect the socket under it rather
    // than staying subscribed to the previous org's rooms, and drop any
    // state from the org we just left so nothing bleeds across the switch.
    setRecruits(new Map());
    setEvents([]);
    setMyTasks([]);
    setTaskUpdatesById(new Map());

    (async () => {
      const token = await getToken();
      if (!token || !active) return;

      const s = getSocket(token);
      setSocket(s);

      s.on("task:event", (event: TaskEventRecord) => {
        setEvents((prev) => [event, ...prev].slice(0, 200));
      });
      s.on("task:updated", (task: TaskRecord) => {
        setTaskUpdatesById((prev) => new Map(prev).set(task._id, task));
        refreshMyTasks().catch(() => {});
      });

      const [recruitList, pastEvents] = await Promise.all([
        apiRequest<RecruitSummary[]>("/api/org/recruits", tokenRef.current),
        apiRequest<TaskEventRecord[]>("/api/tasks/recent-events", tokenRef.current),
      ]);
      if (!active) return;
      setRecruits(new Map(recruitList.map((r) => [r._id, r])));
      // Backfill so a page reload doesn't show an empty feed — pastEvents is
      // already newest-first, matching how live socket events get prepended.
      setEvents(pastEvents);

      await refreshMyTasks();
    })();

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organization?.id]);

  const recruitName = (id: string | null | undefined): string => {
    if (!id) return "—";
    return recruits.get(id)?.name ?? id.slice(0, 6);
  };

  const createTask: AppDataValue["createTask"] = (title, description) =>
    new Promise((resolve) => {
      if (!socket) {
        resolve({ ok: false, error: "Not connected" });
        return;
      }
      socket.emit("task:create", { title, description }, (res: { ok: boolean; taskId?: string; playbookId?: string | null; error?: string }) => {
        resolve(res);
      });
    });

  const approve: AppDataValue["approve"] = async (taskId, reasoning) => {
    await apiRequest(`/api/tasks/${taskId}/approve`, tokenRef.current, {
      method: "POST",
      body: JSON.stringify({ reasoning }),
    });
    await refreshMyTasks();
  };

  const reject: AppDataValue["reject"] = async (taskId, reasoning) => {
    await apiRequest(`/api/tasks/${taskId}/reject`, tokenRef.current, {
      method: "POST",
      body: JSON.stringify({ reasoning }),
    });
    await refreshMyTasks();
  };

  const delegate: AppDataValue["delegate"] = async (taskId, targetDesignationId, reasoning) => {
    await apiRequest(`/api/tasks/${taskId}/delegate`, tokenRef.current, {
      method: "POST",
      body: JSON.stringify({ targetDesignationId, reasoning }),
    });
    await refreshMyTasks();
  };

  const answerQuestion: AppDataValue["answerQuestion"] = async (taskId, answer) => {
    await apiRequest(`/api/tasks/${taskId}/answer`, tokenRef.current, {
      method: "POST",
      body: JSON.stringify({ reasoning: answer }),
    });
    await refreshMyTasks();
  };

  const value = useMemo<AppDataValue>(
    () => ({
      socket,
      recruits,
      recruitName,
      events,
      myTasks,
      taskUpdatesById,
      refreshMyTasks,
      createTask,
      approve,
      reject,
      delegate,
      answerQuestion,
    }),
    [socket, recruits, events, myTasks, taskUpdatesById]
  );

  return <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>;
}

export function useAppData(): AppDataValue {
  const ctx = useContext(AppDataContext);
  if (!ctx) throw new Error("useAppData must be used within AppDataProvider");
  return ctx;
}
