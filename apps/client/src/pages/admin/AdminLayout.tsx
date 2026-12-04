import { useAuth } from "@clerk/clerk-react";
import { NavLink, Outlet } from "react-router-dom";

function AdminTab({ to, label }: { to: string; label: string }) {
  return (
    <NavLink
      to={to}
      end
      className={({ isActive }) =>
        `px-3 py-2 text-sm rounded ${isActive ? "bg-slate-800 text-white" : "text-slate-400 hover:text-white"}`
      }
    >
      {label}
    </NavLink>
  );
}

export default function AdminLayout() {
  const { orgRole, isLoaded } = useAuth();

  if (!isLoaded) return null;

  const isAdmin = orgRole === "org:admin";
  if (!isAdmin) {
    return (
      <div className="h-[calc(100vh-49px)] flex items-center justify-center text-slate-400">
        Admin access required.
      </div>
    );
  }

  return (
    <div className="h-[calc(100vh-49px)] overflow-y-auto">
      <div className="flex gap-2 border-b border-slate-800 px-4 py-2">
        <AdminTab to="/admin" label="Dashboard" />
        <AdminTab to="/admin/recruits" label="Recruits" />
        <AdminTab to="/admin/recruits/new" label="Add recruit" />
        <AdminTab to="/admin/credentials" label="Credentials" />
        <AdminTab to="/admin/org-chart" label="Org chart" />
        <AdminTab to="/admin/contracts" label="Contracts" />
        <AdminTab to="/admin/integrations" label="Integrations" />
        <AdminTab to="/admin/jobs" label="Failed jobs" />
      </div>
      <Outlet />
    </div>
  );
}
