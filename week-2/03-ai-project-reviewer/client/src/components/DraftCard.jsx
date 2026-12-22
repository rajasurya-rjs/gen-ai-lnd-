import { useState } from "react";
import { api } from "../api.js";
import StatusBadge from "./StatusBadge.jsx";
import ErrorBanner from "./ErrorBanner.jsx";

const MAX = 8000;

/**
 * One AI draft. The draft text is read-only; the instructor edits a separate
 * "final feedback" textarea (prefilled from the draft) and must click
 * "Approve and release" explicitly. Approval sends only finalFeedback.
 */
export default function DraftCard({ review, index, canApprove, onApproved }) {
  const [finalText, setFinalText] = useState(review.draftFeedback.slice(0, MAX));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const edited = finalText !== review.draftFeedback;

  async function approve() {
    setSaving(true);
    setError(null);
    try {
      await api.approveReview(review._id, finalText);
      await onApproved?.();
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  }

  return (
    <article className="draft-card" data-review-id={review._id}>
      <header className="draft-head">
        <h3>AI draft #{index}</h3>
        <StatusBadge status="draft" />
      </header>
      <p className="muted small">
        Generated {new Date(review.createdAt).toLocaleString()} by {review.model ?? "model"}
        {review.generationAttempts > 1 ? ` (${review.generationAttempts} attempts)` : ""} | not visible to the student
      </p>
      <pre className="feedback draft-text">{review.draftFeedback}</pre>

      {canApprove ? (
        <div className="approve-box">
          <label>
            Final feedback (edit before release) {edited && <span className="edited">edited</span>}
            <textarea rows={10} value={finalText} maxLength={MAX} onChange={(e) => setFinalText(e.target.value)} />
          </label>
          <p className="muted small">
            {finalText.length}/{MAX} characters. The AI draft above is stored unchanged; only this text is released.
          </p>
          <ErrorBanner error={error} onDismiss={() => setError(null)} />
          <button type="button" className="btn approve" onClick={approve} disabled={saving || !finalText.trim()}>
            {saving ? "Approving..." : "Approve and release"}
          </button>
        </div>
      ) : (
        <p className="muted small">Comparison only (feedback already released for this submission).</p>
      )}
    </article>
  );
}
