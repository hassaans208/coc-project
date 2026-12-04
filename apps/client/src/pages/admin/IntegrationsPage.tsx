import { useAuth } from "@clerk/clerk-react";
import { useEffect, useState } from "react";
import { apiRequest } from "../../lib/api.ts";

interface SlackStatus {
  connected: boolean;
  teamName?: string;
  defaultChannelId?: string | null;
}

interface SlackChannel {
  id: string;
  name: string;
}

export default function IntegrationsPage() {
  const { getToken } = useAuth();
  const [status, setStatus] = useState<SlackStatus | null>(null);
  const [channels, setChannels] = useState<SlackChannel[]>([]);
  const [selectedChannel, setSelectedChannel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    const data = await apiRequest<SlackStatus>("/api/integrations/slack/status", getToken);
    setStatus(data);
    if (data.connected) {
      const chans = await apiRequest<SlackChannel[]>("/api/integrations/slack/channels", getToken).catch(() => []);
      setChannels(chans);
      setSelectedChannel(data.defaultChannelId ?? "");
    }
  };

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleConnect = async () => {
    setError(null);
    try {
      // Fetched via an authenticated request (so the server knows which org
      // is connecting and can sign that into the OAuth state) — the actual
      // redirect to Slack afterward is a plain navigation, which can't carry
      // a Bearer token itself.
      const { url } = await apiRequest<{ url: string }>("/api/integrations/slack/install-url", getToken);
      window.location.href = url;
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleDisconnect = async () => {
    setBusy(true);
    setError(null);
    try {
      await apiRequest("/api/integrations/slack/disconnect", getToken, { method: "POST" });
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleSetChannel = async (channelId: string) => {
    setSelectedChannel(channelId);
    try {
      await apiRequest("/api/integrations/slack/default-channel", getToken, {
        method: "PATCH",
        body: JSON.stringify({ channelId }),
      });
    } catch (err) {
      setError((err as Error).message);
    }
  };

  if (!status) return <div className="p-6 text-slate-500">Loading…</div>;

  return (
    <div className="p-6 space-y-6 max-w-lg">
      <h1 className="text-xl font-semibold">Integrations</h1>

      <div className="rounded border border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-medium">Slack</h2>
          <span className={`text-xs uppercase tracking-wide ${status.connected ? "text-emerald-400" : "text-slate-500"}`}>
            {status.connected ? "Connected" : "Not connected"}
          </span>
        </div>

        {status.connected ? (
          <>
            <p className="text-sm text-slate-400">Workspace: {status.teamName}</p>
            <label className="block space-y-1">
              <span className="text-xs uppercase tracking-wide text-slate-500">Default channel for task summaries</span>
              <select
                className="w-full rounded bg-slate-800 px-2 py-1.5 text-sm"
                value={selectedChannel}
                onChange={(e) => handleSetChannel(e.target.value)}
              >
                <option value="">— none —</option>
                {channels.map((c) => (
                  <option key={c.id} value={c.id}>
                    #{c.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="rounded bg-red-600 px-3 py-1.5 text-sm disabled:opacity-50"
              disabled={busy}
              onClick={handleDisconnect}
            >
              Disconnect
            </button>
          </>
        ) : (
          <button className="rounded bg-emerald-600 px-4 py-2 text-sm font-medium" onClick={handleConnect}>
            Connect Slack
          </button>
        )}

        {error && <p className="text-sm text-red-400">{error}</p>}
      </div>
    </div>
  );
}
