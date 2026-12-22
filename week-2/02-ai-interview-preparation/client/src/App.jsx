import React, { useCallback, useEffect, useState } from "react";
import { profilesApi } from "./services/api.js";
import { useHashRoute, navigate } from "./hashRoute.js";
import ProfilesPage from "./pages/ProfilesPage.jsx";
import PracticePage from "./pages/PracticePage.jsx";
import HistoryPage from "./pages/HistoryPage.jsx";
import { ErrorBanner } from "./components/Status.jsx";

const PAGES = [
  { id: "profiles", label: "Profiles" },
  { id: "practice", label: "Practice" },
  { id: "history", label: "Feedback history" },
];

/**
 * The page and the selected profile live in the URL hash (#/practice?profile=<id>),
 * so a browser refresh reopens the same page for the same profile and re-reads
 * everything from the API.
 */
export default function App() {
  const { page, profileId } = useHashRoute();
  const [profiles, setProfiles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadProfiles = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setProfiles(await profilesApi.list());
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProfiles();
  }, [loadProfiles]);

  const selected = profiles.find((p) => p._id === profileId) ?? null;
  const go = (target, id = profileId) => navigate(target, id);

  return (
    <div className="layout">
      <header className="topbar">
        <div className="brand">
          Interview Prep <span>Workspace</span>
        </div>
        <nav aria-label="Pages">
          {PAGES.map((p) => (
            <a key={p.id} href={`#/${p.id}${profileId ? `?profile=${profileId}` : ""}`} className={page === p.id ? "active" : ""} aria-current={page === p.id ? "page" : undefined}>
              {p.label}
            </a>
          ))}
        </nav>
      </header>

      <main>
        {error && <ErrorBanner message={`Could not load profiles: ${error}`} onRetry={loadProfiles} />}
        {page === "profiles" && <ProfilesPage profiles={profiles} loading={loading} onCreated={loadProfiles} selectedId={profileId} go={go} />}
        {page === "practice" && <PracticePage profiles={profiles} loading={loading} profile={selected} profileId={profileId} go={go} />}
        {page === "history" && <HistoryPage profiles={profiles} loading={loading} profile={selected} profileId={profileId} go={go} />}
      </main>
      <footer className="footer">Week 2 / Assignment 02 - synthetic data only. Feedback is AI-generated practice guidance, not an official assessment.</footer>
    </div>
  );
}
