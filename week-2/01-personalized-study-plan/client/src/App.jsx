import React, { useState, useEffect } from "react";
import { api } from "./services/api.js";
import Dashboard from "./pages/Dashboard.jsx";
import Goals from "./pages/Goals.jsx";
import Plans from "./pages/Plans.jsx";
import Chat from "./pages/Chat.jsx";
import { initialAiPlanState } from "./components/AiPlanPanel.jsx";

export default function App() {
  const [page, setPage] = useState("Dashboard"),
    [goals, setGoals] = useState([]),
    [plans, setPlans] = useState([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    // AI preview/confirm state lives here so a draft survives switching pages.
    [aiPlan, setAiPlan] = useState(() => initialAiPlanState());

  async function load() {
    const [g, p] = await Promise.all([api("/goals"), api("/plans")]);
    setGoals(g);
    setPlans(p);
  }
  const reload = () => load().catch((e) => setError(e.message));
  useEffect(() => {
    reload();
  }, []);

  async function run(path, method, body) {
    if (busy) return false;
    setBusy(true);
    setError("");
    try {
      await api(path, method, body);
      await load();
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="layout">
      <aside>
        <div className="brand">
          StudyPilot <span>AI</span>
        </div>
        <small>STUDENT WORKSPACE</small>
        <nav>
          {["Dashboard", "Goals", "Plans", "Assistant"].map((p) => (
            <button key={p} className={page === p ? "active" : ""} onClick={() => setPage(p)}>
              {p}
            </button>
          ))}
        </nav>
        <footer>Week 2 · AI study plans</footer>
      </aside>
      <main>
        {error && (
          <div role="alert" className="error">
            {error}{" "}
            <button
              className="secondary"
              onClick={() => {
                setError("");
                reload();
              }}
            >
              Retry / refresh
            </button>
          </div>
        )}
        {busy && <p role="status">Saving…</p>}
        {page === "Dashboard" && <Dashboard goals={goals} plans={plans} navigate={setPage} />}
        {page === "Goals" && <Goals goals={goals} run={run} />}
        {page === "Plans" && (
          <Plans goals={goals} plans={plans} run={run} aiPlan={aiPlan} setAiPlan={setAiPlan} reload={reload} />
        )}
        {page === "Assistant" && <Chat />}
      </main>
    </div>
  );
}
