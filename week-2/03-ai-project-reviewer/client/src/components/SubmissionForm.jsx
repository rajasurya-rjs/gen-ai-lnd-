import { useEffect, useState } from "react";
import { api } from "../api.js";
import ErrorBanner from "./ErrorBanner.jsx";

const EMPTY = { rubricId: "", projectName: "", summary: "", codeExcerpt: "" };

/** Create a synthetic submission. The code excerpt is optional (summary-only submissions are allowed). */
export default function SubmissionForm({ rubrics, onCreated }) {
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!form.rubricId && rubrics.length) setForm((f) => ({ ...f, rubricId: rubrics[0]._id }));
  }, [rubrics, form.rubricId]);

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const created = await api.createSubmission(form);
      setForm({ ...EMPTY, rubricId: form.rubricId });
      await onCreated?.(created);
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <label>
        Rubric
        <select value={form.rubricId} onChange={set("rubricId")}>
          {rubrics.length === 0 && <option value="">No rubrics yet - create one first</option>}
          {rubrics.map((r) => (
            <option key={r._id} value={r._id}>
              {r.title}
            </option>
          ))}
        </select>
      </label>
      <label>
        Project name
        <input value={form.projectName} maxLength={120} onChange={set("projectName")} placeholder="e.g. TaskTrack API (synthetic student)" />
      </label>
      <label>
        Summary <span className="muted">(required, max 4000)</span>
        <textarea rows={4} value={form.summary} maxLength={4000} onChange={set("summary")} placeholder="What the student says they built" />
      </label>
      <label>
        Code excerpt <span className="muted">(optional, max 8000)</span>
        <textarea className="mono" rows={6} value={form.codeExcerpt} maxLength={8000} onChange={set("codeExcerpt")} placeholder="Selected code (leave empty for a summary-only submission)" />
      </label>
      <ErrorBanner error={error} />
      <div className="form-actions">
        <button type="submit" className="btn primary" disabled={saving}>
          {saving ? "Saving..." : "Create submission"}
        </button>
      </div>
    </form>
  );
}
