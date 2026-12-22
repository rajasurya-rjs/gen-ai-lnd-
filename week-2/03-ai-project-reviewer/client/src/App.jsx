import { useCallback, useEffect, useState } from "react";
import { api } from "./api.js";
import SubmissionList from "./components/SubmissionList.jsx";
import SubmissionDetail from "./components/SubmissionDetail.jsx";
import RubricForm from "./components/RubricForm.jsx";
import SubmissionForm from "./components/SubmissionForm.jsx";
import ErrorBanner from "./components/ErrorBanner.jsx";

/** The selected submission lives in the URL hash, so a page refresh reopens it (data reloads from the API). */
const readHash = () => new URLSearchParams(window.location.hash.slice(1)).get("submission");

export default function App() {
  const [rubrics, setRubrics] = useState([]);
  const [submissions, setSubmissions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedId, setSelectedId] = useState(readHash);
  const [panel, setPanel] = useState("submission");

  const reload = useCallback(async () => {
    try {
      const [r, s] = await Promise.all([api.listRubrics(), api.listSubmissions()]);
      setRubrics(r);
      setSubmissions(s);
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
    const onHash = () => setSelectedId(readHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [reload]);

  const select = (id) => {
    window.location.hash = id ? `submission=${id}` : "";
    setSelectedId(id);
  };

  const selected = submissions.find((s) => s._id === selectedId) ?? null;

  return (
    <div className="app">
      <header className="topbar">
        <div>
          <h1>Project Review Dashboard</h1>
          <p className="muted">
            AI drafts are suggestions for the instructor. Nothing is released until an instructor edits and approves it.
          </p>
        </div>
        <button type="button" className="btn ghost" onClick={reload}>
          Refresh data
        </button>
      </header>

      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <div className="layout">
        <aside className="sidebar">
          <section className="panel">
            <h2>Submissions</h2>
            {loading ? (
              <p className="muted">Loading submissions...</p>
            ) : (
              <SubmissionList submissions={submissions} selectedId={selectedId} onSelect={select} />
            )}
          </section>

          <section className="panel">
            <div className="tabs" role="tablist">
              <button type="button" role="tab" aria-selected={panel === "submission"} className={panel === "submission" ? "tab active" : "tab"} onClick={() => setPanel("submission")}>
                New submission
              </button>
              <button type="button" role="tab" aria-selected={panel === "rubric"} className={panel === "rubric" ? "tab active" : "tab"} onClick={() => setPanel("rubric")}>
                New rubric
              </button>
            </div>
            {panel === "submission" ? (
              <SubmissionForm
                rubrics={rubrics}
                onCreated={async (s) => {
                  await reload();
                  select(s._id);
                }}
              />
            ) : (
              <RubricForm
                onCreated={async () => {
                  await reload();
                  setPanel("submission");
                }}
              />
            )}
          </section>
        </aside>

        <main className="main">
          {selected ? (
            <SubmissionDetail key={selected._id} submissionId={selected._id} onChanged={reload} />
          ) : selectedId && !loading ? (
            <section className="panel empty">
              <p>Submission {selectedId} was not found.</p>
            </section>
          ) : (
            <section className="panel empty">
              <p>Select a submission to review it, or create one with the form.</p>
            </section>
          )}
        </main>
      </div>
    </div>
  );
}
