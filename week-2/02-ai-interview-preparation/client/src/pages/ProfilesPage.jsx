import React, { useState } from "react";
import { profilesApi } from "../services/api.js";
import { ErrorBanner, Loading, ProfileSummary } from "../components/Status.jsx";

const LEVELS = ["Beginner", "Intermediate", "Advanced"];
const EMPTY = { role: "", experienceLevel: "Intermediate", topics: "" };

/** Profile creation form + list of saved profiles (select one to practise or view history). */
export default function ProfilesPage({ profiles, loading, onCreated, selectedId, go }) {
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [created, setCreated] = useState("");

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setCreated("");
    try {
      // Split the comma-separated input; the server validates and trims again.
      const topics = form.topics.split(",").map((t) => t.trim()).filter(Boolean);
      const profile = await profilesApi.create({ role: form.role, experienceLevel: form.experienceLevel, topics });
      setForm(EMPTY);
      setCreated(`Saved "${profile.role}" (${profile.experienceLevel}).`);
      await onCreated();
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <h1>Interview profiles</h1>
      <p className="lead">A profile stores the target role, experience level and topics. Every AI call reloads the saved profile from MongoDB.</p>

      <section className="panel">
        <h2>Create a profile</h2>
        {/* noValidate: the server is the source of truth for validation and returns field-level errors. */}
        <form onSubmit={submit} noValidate>
          <div className="formgrid">
            <label>
              Target role
              <input value={form.role} onChange={(e) => set("role", e.target.value)} placeholder="e.g. Frontend Developer" maxLength={80} />
            </label>
            <label>
              Experience level
              <select value={form.experienceLevel} onChange={(e) => set("experienceLevel", e.target.value)}>
                {LEVELS.map((l) => (
                  <option key={l}>{l}</option>
                ))}
              </select>
            </label>
            <label className="wide">
              Topics (comma separated)
              <input value={form.topics} onChange={(e) => set("topics", e.target.value)} placeholder="e.g. JavaScript, React, Browser APIs" />
            </label>
          </div>
          <button type="submit" disabled={saving}>
            {saving ? "Saving..." : "Save profile"}
          </button>
        </form>
        {error && <ErrorBanner message={error.message} details={error.details} />}
        {created && (
          <p className="success" role="status">
            {created}
          </p>
        )}
      </section>

      <section>
        <h2>Saved profiles</h2>
        {loading && <Loading>Loading profiles...</Loading>}
        {!loading && profiles.length === 0 && <p className="empty">No profiles yet. Create one above or run <code>npm run seed</code> in the server folder.</p>}
        <div className="cards">
          {profiles.map((p) => (
            <article key={p._id} className={`card ${p._id === selectedId ? "selected" : ""}`}>
              <ProfileSummary profile={p} />
              <p className="muted small">Created {new Date(p.createdAt).toLocaleString()}</p>
              <div className="actions">
                <button type="button" onClick={() => go("practice", p._id)}>
                  Practise
                </button>
                <button type="button" className="secondary" onClick={() => go("history", p._id)}>
                  Feedback history
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}
