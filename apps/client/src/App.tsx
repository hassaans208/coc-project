import { Routes, Route } from "react-router-dom";

function Home() {
  return (
    <div className="flex h-screen items-center justify-center bg-slate-950 text-slate-100">
      <h1 className="text-2xl font-semibold">Chain of Command</h1>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
    </Routes>
  );
}
