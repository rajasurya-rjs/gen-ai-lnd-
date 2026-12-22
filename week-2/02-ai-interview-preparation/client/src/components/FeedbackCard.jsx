import React from "react";

const LABEL = /^(Score|Verdict|Correctness|Edge cases|Complexity|Missing concepts|Reasoning|Improvement):\s*/;

/** Splits the saved plain-text feedback back into labelled sections for display. */
function sections(feedback) {
  const out = [];
  for (const line of feedback.split("\n")) {
    const m = LABEL.exec(line);
    if (m) out.push({ label: m[1], text: line.slice(m[0].length) });
    else if (out.length) out[out.length - 1].text += `\n${line}`;
  }
  return out.filter((s) => s.label !== "Score" && s.label !== "Verdict");
}

function scoreClass(score) {
  if (score >= 8) return "good";
  if (score >= 4) return "mid";
  return "bad";
}

export default function FeedbackCard({ review, showAnswer = true, highlight = false }) {
  return (
    <article className={`feedback ${highlight ? "highlight" : ""}`} data-testid="feedback-card">
      <header>
        <span className={`score ${scoreClass(review.score)}`}>{review.score}/10</span>
        <span className="verdict">{review.verdict}</span>
        <span className="chip rubric">{review.rubric === "coding" ? "Coding rubric" : "Conceptual rubric"}</span>
        <time dateTime={review.createdAt}>{new Date(review.createdAt).toLocaleString()}</time>
      </header>
      <p className="question">
        <span className="muted">Question:</span> {review.question}
      </p>
      {showAnswer && (
        <details>
          <summary>Your answer</summary>
          <p className="answer">{review.answer}</p>
        </details>
      )}
      <dl>
        {sections(review.feedback).map((s) => (
          <div key={s.label} className={s.label === "Improvement" ? "improvement" : ""}>
            <dt>{s.label}</dt>
            <dd>{s.text}</dd>
          </div>
        ))}
      </dl>
    </article>
  );
}
