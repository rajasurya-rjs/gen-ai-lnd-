import React, { useCallback, useEffect, useState } from "react";
import { profilesApi } from "../services/api.js";
import { ErrorBanner, Loading, ProfileSelect, ProfileSummary } from "../components/Status.jsx";
import FeedbackCard from "../components/FeedbackCard.jsx";

/** Saved reviews (newest first) and question sets for one profile, read from MongoDB via the API. */
export default function HistoryPage({ profiles, loading, profile, profileId, go }) {
  const [reviews, setReviews] = useState([]);
  const [sets, setSets] = useState([]);
  const [state, setState] = useState("idle"); // idle | loading | ready | error
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!profileId) return;
    setState("loading");
    setError("");
    try {
      const [r, s] = await Promise.all([profilesApi.reviews(profileId), profilesApi.practiceSets(profileId)]);
      setReviews(r);
      setSets(s);
      setState("ready");
    } catch (e) {
      setError(e.message);
      setState("error");
    }
  }, [profileId]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <>
      <h1>Feedback history</h1>
      <ProfileSelect profiles={profiles} value={profileId} onChange={(id) => go("history", id)} />
      {loading && <Loading>Loading profiles...</Loading>}
      {!profileId && !loading && <p className="empty">Select a saved profile to see its saved feedback.</p>}
      {profile && <ProfileSummary profile={profile} />}
      {state === "loading" && <Loading>Loading saved feedback...</Loading>}
      {state === "error" && <ErrorBanner message={`Could not load history: ${error}`} onRetry={load} />}

      {state === "ready" && (
        <>
          <section>
            <h2>
              Answer reviews <span className="count">{reviews.length}</span>
            </h2>
            {reviews.length === 0 && <p className="empty">No reviews saved for this profile yet.</p>}
            <div className="stack" data-testid="review-list">
              {reviews.map((r) => (
                <FeedbackCard key={r._id} review={r} />
              ))}
            </div>
          </section>

          <section>
            <h2>
              Question sets <span className="count">{sets.length}</span>
            </h2>
            {sets.length === 0 && <p className="empty">No question sets generated yet.</p>}
            {sets.map((s) => (
              <details key={s._id} className="set">
                <summary>
                  {s.questionCount} questions - {new Date(s.createdAt).toLocaleString()}
                </summary>
                <pre className="plain">{s.questionsText}</pre>
              </details>
            ))}
          </section>
        </>
      )}
    </>
  );
}
