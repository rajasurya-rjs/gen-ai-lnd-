import { useState } from "react";
import { api } from "../api.js";
import { MOCK_RUBRIC } from "../mockData.js";
import ErrorBanner from "./ErrorBanner.jsx";

const clone = (r) => ({ ...r, criteria: r.criteria.map((c) => ({ ...c })) });

/** Create a rubric. Prefilled with the synthetic mock rubric (functionality, validation, error handling, code organization). */
export default function RubricForm({ onCreated }) {
  const [form, setForm] = useState(() => clone(MOCK_RUBRIC));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(null);

  const setCriterion = (i, key, value) =>
    setForm((f) => ({ ...f, criteria: f.criteria.map((c, j) => (j === i ? { ...c, [key]: value } : c)) }));

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const rubric = await api.createRubric(form);
      setSaved(rubric.title);
      await onCreated?.(rubric);
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <label>
        Title
        <input value={form.title} maxLength={120} onChange={(e) => setForm({ ...form, title: e.target.value })} />
      </label>
      <label>
        Assignment instructions
        <textarea rows={4} value={form.assignmentInstructions} maxLength={4000} onChange={(e) => setForm({ ...form, assignmentInstructions: e.target.value })} />
      </label>
      <fieldset>
        <legend>Criteria ({form.criteria.length})</legend>
        {form.criteria.map((c, i) => (
          <div className="criterion-row" key={i}>
            <input aria-label={`Criterion ${i + 1} name`} placeholder="Name" value={c.name} maxLength={80} onChange={(e) => setCriterion(i, "name", e.target.value)} />
            <textarea aria-label={`Criterion ${i + 1} description`} placeholder="Description" rows={2} value={c.description} maxLength={500} onChange={(e) => setCriterion(i, "description", e.target.value)} />
            <button type="button" className="btn ghost small" onClick={() => setForm((f) => ({ ...f, criteria: f.criteria.filter((_, j) => j !== i) }))}>
              Remove
            </button>
          </div>
        ))}
        <button type="button" className="btn ghost small" onClick={() => setForm((f) => ({ ...f, criteria: [...f.criteria, { name: "", description: "" }] }))}>
          Add criterion
        </button>
      </fieldset>
      <ErrorBanner error={error} />
      {saved && !error && <p className="ok">Saved rubric "{saved}".</p>}
      <div className="form-actions">
        <button type="submit" className="btn primary" disabled={saving}>
          {saving ? "Saving..." : "Save rubric"}
        </button>
        <button type="button" className="btn ghost" onClick={() => setForm(clone(MOCK_RUBRIC))}>
          Reset to mock rubric
        </button>
      </div>
    </form>
  );
}
