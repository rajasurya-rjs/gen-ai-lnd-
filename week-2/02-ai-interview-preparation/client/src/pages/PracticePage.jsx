import React, { useCallback, useEffect, useState } from "react";
import { practiceApi, profilesApi } from "../services/api.js";
import { ErrorBanner, Loading, ProfileSelect, ProfileSummary } from "../components/Status.jsx";
import FeedbackCard from "../components/FeedbackCard.jsx";

const RUBRICS = [
  { id: "conceptual", label: "Conceptual", hint: "Correctness, missing concepts, reasoning" },
  { id: "coding", label: "Coding", hint: "Correctness, edge cases, complexity, reasoning" },
];

/**
 * Practice flow: generate a question set for the selected profile, pick (or
 * type) a question, write an answer and get it reviewed. The latest question
 * set and the latest review are re-read from the API on load, so they survive
 * a refresh.
 */
export default function PracticePage({ profiles, loading, profile, profileId, go }) {
  const [count, setCount] = useState(5);
  const [practiceSet, setPracticeSet] = useState(null);
  const [latestReview, setLatestReview] = useState(null);
  const [savedLoading, setSavedLoading] = useState(false);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [rubric, setRubric] = useState("conceptual");
  const [busy, setBusy] = useState(""); // "generate" | "review" | ""
  const [error, setError] = useState(null);
  const [justReviewed, setJustReviewed] = useState(false);

  const loadSaved = useCallback(async () => {
    if (!profileId) return;
    setSavedLoading(true);
    try {
      const [sets, reviews] = await Promise.all([profilesApi.practiceSets(profileId), profilesApi.reviews(profileId)]);
      setPracticeSet(sets[0] ?? null);
      setLatestReview(reviews[0] ?? null);
    } catch (e) {
      setError(e);
    } finally {
      setSavedLoading(false);
    }
  }, [profileId]);

  useEffect(() => {
    setPracticeSet(null);
    setLatestReview(null);
    setQuestion("");
    setAnswer("");
    setError(null);
    setJustReviewed(false);
    loadSaved();
  }, [loadSaved]);

  async function generate() {
    setBusy("generate");
    setError(null);
    try {
      const set = await practiceApi.generate(profileId, Number(count));
      setPracticeSet(set);
    } catch (e) {
      setError(e);
    } finally {
      setBusy("");
    }
  }

  async function review(e) {
    e.preventDefault();
    setBusy("review");
    setError(null);
    setJustReviewed(false);
    try {
      const saved = await practiceApi.review({ profileId, question, answer, rubric });
      setLatestReview(saved);
      setJustReviewed(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy("");
    }
  }

  return (
    <>
      <h1>Practice</h1>
      <ProfileSelect profiles={profiles} value={profileId} onChange={(id) => go("practice", id)} />
      {loading && <Loading>Loading profiles...</Loading>}
      {!loading && profileId && !profile && <ErrorBanner message="That profile was not found. Choose another saved profile." />}
      {!profileId && !loading && <p className="empty">Select a saved profile to generate questions.</p>}

      {profile && (
        <>
          <ProfileSummary profile={profile} />
          {error && <ErrorBanner message={error.message} details={error.details} />}

          <section className="panel">
            <h2>1. Generate interview questions</h2>
            <div className="row">
              <label className="narrow">
                Number of questions (1-10)
                <input type="number" min="1" max="10" value={count} onChange={(e) => setCount(e.target.value)} />
              </label>
              <button type="button" onClick={generate} disabled={!!busy}>
                {busy === "generate" ? "Generating..." : "Generate questions"}
              </button>
            </div>
            {busy === "generate" && <Loading>The interviewer model is writing {count} questions for this profile...</Loading>}
            {savedLoading && <Loading>Loading saved question set...</Loading>}
            {practiceSet && (
              <div className="questions" data-testid="practice-set">
                <p className="muted small">
                  Saved question set ({practiceSet.questionCount} questions) - {new Date(practiceSet.createdAt).toLocaleString()}
                </p>
                <ol>
                  {practiceSet.questions.map((q, i) => (
                    <li key={i}>
                      <span>{q}</span>
                      <button type="button" className="link" onClick={() => setQuestion(q)} disabled={!!busy}>
                        Answer this
                      </button>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </section>

          <section className="panel">
            <h2>2. Answer and get feedback</h2>
            <form onSubmit={review} noValidate>
              <label>
                Question
                <textarea rows={2} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Pick a generated question above or type your own, e.g. Explain closures in JavaScript." />
              </label>
              <fieldset className="rubrics">
                <legend>Evaluation rubric</legend>
                {RUBRICS.map((r) => (
                  <label key={r.id} className={`radio ${rubric === r.id ? "checked" : ""}`}>
                    <input type="radio" name="rubric" value={r.id} checked={rubric === r.id} onChange={() => setRubric(r.id)} />
                    <span>
                      <strong>{r.label}</strong>
                      <small>{r.hint}</small>
                    </span>
                  </label>
                ))}
              </fieldset>
              <label>
                Your answer
                <textarea rows={7} value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Write your answer as you would say it in the interview." />
              </label>
              <button type="submit" disabled={!!busy}>
                {busy === "review" ? "Reviewing..." : "Get feedback"}
              </button>
            </form>
            {busy === "review" && <Loading>The evaluator model is reviewing your answer...</Loading>}
          </section>

          {latestReview && (
            <section>
              <h2>{justReviewed ? "Feedback (saved)" : "Latest saved feedback"}</h2>
              <FeedbackCard review={latestReview} highlight={justReviewed} />
              <p>
                <button type="button" className="secondary" onClick={() => go("history", profileId)}>
                  See all feedback for this profile
                </button>
              </p>
            </section>
          )}
        </>
      )}
    </>
  );
}
