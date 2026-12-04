import { CreateOrganization, OrganizationSwitcher, SignedIn, SignedOut, SignInButton, UserButton, useAuth } from "@clerk/clerk-react";
import type { ReactNode } from "react";
import { NavLink, Route, Routes } from "react-router-dom";
import { AppDataProvider } from "./context/AppDataContext.tsx";
import ChatPage from "./pages/ChatPage.tsx";
import InboxPage from "./pages/InboxPage.tsx";
import TimelinePage from "./pages/TimelinePage.tsx";
import AdminLayout from "./pages/admin/AdminLayout.tsx";
import DashboardPage from "./pages/admin/DashboardPage.tsx";
import RecruitsPage from "./pages/admin/RecruitsPage.tsx";
import AddRecruitPage from "./pages/admin/AddRecruitPage.tsx";
import CredentialsPage from "./pages/admin/CredentialsPage.tsx";
import OrgChartPage from "./pages/admin/OrgChartPage.tsx";
import ContractsPage from "./pages/admin/ContractsPage.tsx";
import IntegrationsPage from "./pages/admin/IntegrationsPage.tsx";
import FailedJobsPage from "./pages/admin/FailedJobsPage.tsx";

function NavTab({ to, label }: { to: string; label: string }) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        `px-3 py-2 text-sm rounded ${isActive ? "bg-slate-800 text-white" : "text-slate-400 hover:text-white"}`
      }
    >
      {label}
    </NavLink>
  );
}

function AppShell() {
  const { orgRole } = useAuth();
  const isAdmin = orgRole === "org:admin";

  return (
    <div className="flex h-screen flex-col bg-slate-950 text-slate-100">
      <header className="flex items-center justify-between border-b border-slate-800 px-4 py-2">
        <div className="flex items-center gap-2">
          <span className="font-semibold mr-4">Chain of Command</span>
          <NavTab to="/" label="Chat" />
          <NavTab to="/inbox" label="My tasks" />
          <NavTab to="/timeline" label="Timeline" />
          {isAdmin && <NavTab to="/admin" label="Admin" />}
        </div>
        <div className="flex items-center gap-3">
          <OrganizationSwitcher
            hidePersonal
            appearance={{ elements: { organizationSwitcherTrigger: "text-slate-100" } }}
          />
          <UserButton />
        </div>
      </header>
      <main className="flex-1 min-h-0 overflow-hidden">
        <Routes>
          <Route path="/" element={<ChatPage />} />
          <Route path="/inbox" element={<InboxPage />} />
          <Route path="/timeline" element={<TimelinePage />} />
          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<DashboardPage />} />
            <Route path="recruits" element={<RecruitsPage />} />
            <Route path="recruits/new" element={<AddRecruitPage />} />
            <Route path="credentials" element={<CredentialsPage />} />
            <Route path="org-chart" element={<OrgChartPage />} />
            <Route path="contracts" element={<ContractsPage />} />
            <Route path="integrations" element={<IntegrationsPage />} />
            <Route path="jobs" element={<FailedJobsPage />} />
          </Route>
        </Routes>
      </main>
    </div>
  );
}

function RequireOrganization({ children }: { children: ReactNode }) {
  const { orgId, isLoaded } = useAuth();

  if (!isLoaded) return null;

  if (!orgId) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-950 text-slate-100">
        <div className="text-center space-y-4">
          <p className="text-slate-400">Create your company to get started.</p>
          <CreateOrganization />
        </div>
      </div>
    );
  }

  return <>{children}</>;
}

export default function App() {
  return (
    <>
      <SignedOut>
        <div className="flex h-screen items-center justify-center bg-slate-950 text-slate-100">
          <SignInButton />
        </div>
      </SignedOut>
      <SignedIn>
        <RequireOrganization>
          <AppDataProvider>
            <AppShell />
          </AppDataProvider>
        </RequireOrganization>
      </SignedIn>
    </>
  );
}
