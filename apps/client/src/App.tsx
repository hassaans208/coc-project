import { SignedIn, SignedOut, SignInButton, UserButton } from "@clerk/clerk-react";
import { NavLink, Route, Routes } from "react-router-dom";
import { AppDataProvider } from "./context/AppDataContext.tsx";
import ChatPage from "./pages/ChatPage.tsx";
import InboxPage from "./pages/InboxPage.tsx";
import TimelinePage from "./pages/TimelinePage.tsx";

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
  return (
    <div className="flex h-screen flex-col bg-slate-950 text-slate-100">
      <header className="flex items-center justify-between border-b border-slate-800 px-4 py-2">
        <div className="flex items-center gap-2">
          <span className="font-semibold mr-4">Chain of Command</span>
          <NavTab to="/" label="Chat" />
          <NavTab to="/inbox" label="My tasks" />
          <NavTab to="/timeline" label="Timeline" />
        </div>
        <UserButton />
      </header>
      <main className="flex-1 min-h-0 overflow-hidden">
        <Routes>
          <Route path="/" element={<ChatPage />} />
          <Route path="/inbox" element={<InboxPage />} />
          <Route path="/timeline" element={<TimelinePage />} />
        </Routes>
      </main>
    </div>
  );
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
        <AppDataProvider>
          <AppShell />
        </AppDataProvider>
      </SignedIn>
    </>
  );
}
