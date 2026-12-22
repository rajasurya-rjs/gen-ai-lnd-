const LABELS = {
  pending: "Pending review",
  reviewed: "Reviewed",
  draft: "AI draft - not approved",
  approved: "Approved and released",
};

export default function StatusBadge({ status }) {
  return <span className={`badge badge-${status}`}>{LABELS[status] ?? status}</span>;
}
