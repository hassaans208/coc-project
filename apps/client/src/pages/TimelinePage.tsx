import { useAppData } from "../context/AppDataContext.tsx";

export default function TimelinePage() {
  const { events, recruitName } = useAppData();

  return (
    <div className="h-[calc(100vh-49px)] overflow-y-auto p-6">
      <h1 className="text-xl font-semibold mb-4">Task timeline</h1>
      <div className="space-y-2">
        {events.length === 0 && <p className="text-slate-500">No events yet.</p>}
        {events.map((e) => (
          <div key={e._id} className="rounded border border-slate-800 p-3 text-sm">
            <div className="flex items-center justify-between">
              <span className="font-medium">{e.action}</span>
              <span className="text-xs text-slate-500">{new Date(e.createdAt).toLocaleTimeString()}</span>
            </div>
            <div className="text-slate-400">
              {recruitName(e.from)} → {recruitName(e.to)}
            </div>
            {e.reasoning && <div className="mt-1 text-slate-300">{e.reasoning}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}
