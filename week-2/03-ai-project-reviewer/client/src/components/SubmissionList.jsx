import StatusBadge from "./StatusBadge.jsx";

export default function SubmissionList({ submissions, selectedId, onSelect }) {
  if (submissions.length === 0) return <p className="muted">No submissions yet. Create one below.</p>;
  return (
    <ul className="submission-list">
      {submissions.map((s) => (
        <li key={s._id}>
          <button
            type="button"
            className={s._id === selectedId ? "submission-item selected" : "submission-item"}
            onClick={() => onSelect(s._id)}
            aria-current={s._id === selectedId}
          >
            <span className="item-title">{s.projectName}</span>
            <span className="item-meta">{s.rubric?.title ?? "(rubric missing)"}</span>
            <span className="item-row">
              <StatusBadge status={s.status} />
              <span className="item-meta">
                {s.reviewCounts.draft} draft{s.reviewCounts.draft === 1 ? "" : "s"} / {s.reviewCounts.approved} approved
                {s.codeExcerpt ? "" : " / no code"}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
