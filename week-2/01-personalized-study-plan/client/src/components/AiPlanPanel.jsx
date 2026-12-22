import React from "react";
import { api } from "../services/api.js";

export const MAX_PLAN_CHARS = 50000;

/** Fresh AI-plan state for a selected goal (also used to reset a stale preview). */
export function initialAiPlanState(goalId = "") {
  return { goalId, status: "idle", draft: null, text: "", error: null, saved: null, stale: false };
}

/**
 * Preview -> (edit) -> confirm workflow on the Plans page.
 * State lives in App so a draft survives switching pages; it is reset whenever
 * the selected goal changes, and marked stale when the server answers 409.
 *
 * status: idle | loading | preview | confirming | confirmed
 */
export default function AiPlanPanel({ goals, state, setState, onSaved }) {
  const { goalId, status, draft, text, error, saved, stale } = state;
  const goal = goals.find((g) => g._id === goalId);
  const busy = status === "loading" || status === "confirming";
  const tooLong = text.length > MAX_PLAN_CHARS;
  const edited = draft && text !== draft.generatedPlan;
  // The goal list was refreshed and shows a newer version than the preview (the server will answer 409).
  const goalChanged = Boolean(draft && goal && goal.updatedAt !== draft.goalVersion);

  function selectGoal(e) {
    // Changing the goal discards any preview generated for the previous goal.
    setState(initialAiPlanState(e.target.value));
  }

  async function preview() {
    const requestedGoal = goalId;
    setState((s) => ({ ...s, status: "loading", error: null, saved: null }));
    try {
      const result = await api("/plans/preview", "POST", { goalId: requestedGoal });
      // Ignore a late answer for a goal that is no longer selected.
      setState((s) =>
        s.goalId === requestedGoal
          ? { ...s, status: "preview", draft: result, text: result.generatedPlan, error: null, stale: false }
          : s,
      );
    } catch (err) {
      setState((s) =>
        s.goalId === requestedGoal
          ? { ...s, status: s.draft ? "preview" : "idle", error: { message: err.message, status: err.status, code: err.code } }
          : s,
      );
    }
  }

  async function confirm() {
    const requestedGoal = goalId;
    setState((s) => ({ ...s, status: "confirming", error: null }));
    try {
      const plan = await api("/plans/confirm", "POST", {
        goalId: draft.goalId,
        goalVersion: draft.goalVersion,
        generatedPlan: text,
        previewId: draft.previewId, // bonus: a double-click cannot save the same preview twice
        days: draft.days,
      });
      setState((s) => (s.goalId === requestedGoal ? { ...s, status: "confirmed", saved: plan, error: null } : s));
      onSaved?.();
    } catch (err) {
      setState((s) =>
        s.goalId === requestedGoal
          ? {
              ...s,
              status: "preview",
              stale: err.status === 409 || s.stale,
              error: { message: err.message, status: err.status, code: err.code },
            }
          : s,
      );
    }
  }

  function discard() {
    setState(initialAiPlanState(goalId));
  }

  const budget = draft?.budgetCheck;

  return (
    <section className="panel ai-panel" aria-labelledby="ai-plan-heading">
      <h2 id="ai-plan-heading">Personalized AI study plan</h2>
      <p className="muted">
        Generate a day-wise draft from a saved goal. Days and hours are calculated by the app from the goal in the
        database. Nothing is saved until you confirm.
      </p>

      <label>
        Study goal for the AI plan
        <select value={goalId} onChange={selectGoal} disabled={busy} data-testid="ai-goal-select">
          <option value="">Select a goal</option>
          {goals.map((g) => (
            <option key={g._id} value={g._id}>
              {g.subject} - due {g.deadline.slice(0, 10)} - {g.hoursPerDay} h/day
            </option>
          ))}
        </select>
      </label>

      {goal && (
        <div className="goal-summary" aria-label="Selected goal">
          <span className="chip">Topics: {goal.topics.join(", ")}</span>
          <span className="chip">Deadline: {goal.deadline.slice(0, 10)}</span>
          <span className="chip">{goal.hoursPerDay} h/day</span>
          <span className="chip">{goal.proficiency}</span>
        </div>
      )}

      <div className="actions">
        <button type="button" onClick={preview} disabled={!goalId || busy} data-testid="preview-btn">
          {status === "loading" ? "Generating..." : draft ? "Regenerate preview" : "Preview AI plan"}
        </button>
        {draft && status !== "confirmed" && (
          <button type="button" className="secondary" onClick={discard} disabled={busy}>
            Discard draft
          </button>
        )}
      </div>

      {status === "loading" && (
        <p role="status" className="status-line">
          Asking Gemini for a plan... nothing is saved during a preview.
        </p>
      )}

      {error && (
        <div role="alert" className="error" data-testid="ai-error">
          <strong>{error.status ? `HTTP ${error.status}: ` : ""}</strong>
          {error.message}
          {error.status === 409 && (
            <div className="actions">
              <button type="button" onClick={preview} disabled={busy}>
                Generate a fresh preview
              </button>
            </div>
          )}
        </div>
      )}

      {draft && status !== "confirmed" && (
        <div className="draft" data-testid="draft">
          <div className="goal-summary" aria-label="Study budget">
            <span className="chip strong">{draft.days} day(s)</span>
            <span className="chip strong">{draft.hoursPerDay} h/day</span>
            <span className="chip strong">{draft.availableHours} h budget</span>
            <span className="chip">
              {draft.startDate} to {draft.endDate} (UTC, inclusive)
            </span>
            {budget && (
              <span className={`chip ${budget.withinBudget ? "ok" : "warn"}`}>
                Draft schedules {budget.plannedHours ?? "?"} h in {budget.dayHeadings} day heading(s)
              </span>
            )}
            {(stale || goalChanged) && <span className="chip warn">Stale: the goal changed after this preview</span>}
          </div>
          <p className="draft-note">
            This is an AI-generated suggestion, not a verified plan. Review it and edit anything you like; the text
            you confirm is saved as your own approved study plan.
          </p>
          <label>
            Draft plan (editable)
            <textarea
              value={text}
              onChange={(e) => setState((s) => ({ ...s, text: e.target.value }))}
              disabled={busy}
              aria-invalid={tooLong || !text.trim() ? "true" : undefined}
              data-testid="draft-text"
            />
          </label>
          <small className="char-count">
            {text.length.toLocaleString()} / {MAX_PLAN_CHARS.toLocaleString()} characters{edited ? " - edited by you" : ""}
            {!text.trim() ? " - the plan cannot be empty" : ""}
            {tooLong ? " - too long" : ""}
          </small>
          <div className="actions">
            <button
              type="button"
              onClick={confirm}
              disabled={busy || stale || !text.trim() || tooLong}
              data-testid="confirm-btn"
            >
              {status === "confirming" ? "Saving..." : "Confirm and save plan"}
            </button>
          </div>
        </div>
      )}

      {status === "confirmed" && saved && (
        <div className="success" role="status" data-testid="saved-plan">
          <strong>Plan saved.</strong>
          <p>
            "{saved.title}" was saved to MongoDB (id {saved._id}, source: {saved.source}) at{" "}
            {new Date(saved.createdAt).toLocaleString()}. It contains the draft exactly as you approved it
            {edited ? ", including your edits" : ""}. It now appears in the plan list below.
          </p>
          <pre>{saved.generatedPlan}</pre>
          <div className="actions">
            <button type="button" className="secondary" onClick={discard}>
              Start a new preview
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
