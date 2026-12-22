import { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";
import StatusBadge from "./StatusBadge.jsx";
import ErrorBanner from "./ErrorBanner.jsx";
import DraftCard from "./DraftCard.jsx";

const fmt = (d) => (d ? new Date(d).toLocaleString() : "");

/**
 * One submission: its evidence, the rubric, the AI drafts (side by side) and the
 * released feedback. Everything shown here comes from GET /api/submissions/:id/reviews,
 * so a page refresh shows exactly what MongoDB holds.
 */
export default function SubmissionDetail({ submissionId, onChanged }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState(null);

  const load = useCallback(async () => {
    try {
      setData(await api.getReviews(submissionId));
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [submissionId]);

  useEffect(() => {
    load();
  }, [load]);

  async function generate() {
    setGenerating(true);
    setGenError(null);
    try {
      await api.generateDraft(submissionId);
      await load();
      await onChanged?.();
    } catch (err) {
      setGenError(err);
    } finally {
      setGenerating(false);
    }
  }

  async function approved() {
    await load();
    await onChanged?.();
  }

  if (loading) return <section className="panel">Loading submission and reviews...</section>;
  if (error && !data) return <ErrorBanner error={error} />;

  const { submission, reviews } = data;
  const approvedReviews = reviews.filter((r) => r.status === "approved");
  const drafts = reviews.filter((r) => r.status === "draft");
  const hasApproved = approvedReviews.length > 0;

  return (
    <div className="detail">
      <section className="panel">
        <div className="detail-head">
          <div>
            <h2>{submission.projectName}</h2>
            <p className="muted">
              Rubric: {submission.rubric?.title ?? "(missing)"} | Submitted {fmt(submission.createdAt)}
            </p>
          </div>
          <StatusBadge status={submission.status} />
        </div>

        <div className="evidence">
          <div>
            <h3>Summary (student-supplied)</h3>
            <p className="prewrap">{submission.summary}</p>
          </div>
          <div>
            <h3>Code excerpt (student-supplied)</h3>
            {submission.codeExcerpt ? (
              <pre className="code">{submission.codeExcerpt}</pre>
            ) : (
              <p className="notice">No code excerpt was supplied. The AI draft must mark code-dependent criteria as insufficient evidence.</p>
            )}
          </div>
        </div>

        {submission.rubric && (
          <details className="rubric-details">
            <summary>Rubric criteria ({submission.rubric.criteria.length})</summary>
            <ul>
              {submission.rubric.criteria.map((c) => (
                <li key={c.name}>
                  <strong>{c.name}</strong>: {c.description}
                </li>
              ))}
            </ul>
          </details>
        )}

        <div className="generate-row">
          <button type="button" className="btn primary" onClick={generate} disabled={generating}>
            {generating ? "Generating AI draft..." : drafts.length || hasApproved ? "Generate another AI draft (comparison)" : "Generate AI draft"}
          </button>
          {generating && <span className="muted">Gemini is drafting feedback from the rubric and the evidence above. This takes a few seconds.</span>}
        </div>
        <ErrorBanner error={genError} onDismiss={() => setGenError(null)} />
      </section>

      {hasApproved && (
        <section className="panel released">
          <h2>Released feedback (instructor-approved)</h2>
          {approvedReviews.map((r) => (
            <article key={r._id} className="released-card" data-review-id={r._id}>
              <p className="muted">
                <StatusBadge status="approved" /> Approved {fmt(r.approvedAt)} | review {r._id}
              </p>
              <pre className="feedback">{r.finalFeedback}</pre>
              <details>
                <summary>Original AI draft for this review (kept unchanged)</summary>
                <pre className="feedback draft-text">{r.draftFeedback}</pre>
              </details>
            </article>
          ))}
        </section>
      )}

      <section className="panel">
        <h2>
          AI drafts <span className="muted">({drafts.length})</span>
        </h2>
        {drafts.length === 0 ? (
          <p className="muted">{hasApproved ? "No other drafts." : "No drafts yet. Click \"Generate AI draft\"."}</p>
        ) : (
          <>
            {hasApproved && (
              <p className="notice">This submission already has released feedback. Further drafts are kept for comparison only and cannot replace it.</p>
            )}
            <div className={drafts.length > 1 ? "draft-grid two" : "draft-grid"}>
              {drafts.map((r) => (
                <DraftCard key={r._id} review={r} index={reviews.indexOf(r) + 1} canApprove={!hasApproved} onApproved={approved} />
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
