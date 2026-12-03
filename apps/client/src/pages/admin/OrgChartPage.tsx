import { useAuth } from "@clerk/clerk-react";
import { useEffect, useState } from "react";
import { apiRequest } from "../../lib/api.ts";

interface ChartNode {
  id: string;
  title: string;
  departmentId: string;
  parentId: string | null;
  recruit: { name: string; type: "HUMAN" | "AGENT" } | null;
}

function Node({ node, byParent }: { node: ChartNode; byParent: Map<string | null, ChartNode[]> }) {
  const children = byParent.get(node.id) ?? [];
  return (
    <div className="ml-4 border-l border-slate-800 pl-4 pt-2">
      <div className="inline-block rounded border border-slate-800 px-3 py-1.5 text-sm">
        <div className="font-medium">{node.title}</div>
        <div className="text-xs text-slate-500">
          {node.recruit ? `${node.recruit.name} (${node.recruit.type})` : "Vacant"}
        </div>
      </div>
      {children.map((child) => (
        <Node key={child.id} node={child} byParent={byParent} />
      ))}
    </div>
  );
}

export default function OrgChartPage() {
  const { getToken } = useAuth();
  const [nodes, setNodes] = useState<ChartNode[]>([]);

  useEffect(() => {
    apiRequest<ChartNode[]>("/api/org/chart", getToken).then(setNodes);
  }, []);

  const byParent = new Map<string | null, ChartNode[]>();
  for (const n of nodes) {
    const list = byParent.get(n.parentId) ?? [];
    list.push(n);
    byParent.set(n.parentId, list);
  }

  const roots = byParent.get(null) ?? [];

  return (
    <div className="p-6">
      <h1 className="text-xl font-semibold mb-4">Org chart</h1>
      {roots.map((node) => (
        <Node key={node.id} node={node} byParent={byParent} />
      ))}
    </div>
  );
}
