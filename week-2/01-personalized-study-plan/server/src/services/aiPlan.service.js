import { randomUUID } from "node:crypto";
import StudyGoal from "../models/StudyGoal.js";
import StudyPlan from "../models/StudyPlan.js";
import { ConflictError, NotFoundError } from "../core/errors.js";
import { calculateStudyWindow } from "../domain/studyWindow.js";

/**
 * The AI plan workflow, split into two steps that used to be coupled in the
 * starter's generatePlan controller (generate -> StudyPlan.create in one request):
 *
 *   preview(goalId)  : load goal -> validate window -> call planner -> return draft. NO database write.
 *   confirm(input)   : load goal -> check version + window again -> save approved draft. NO model call.
 */
export function createAiPlanService({ planner, logger, now = () => new Date() }) {
  async function loadGoal(goalId) {
    const goal = await StudyGoal.findById(goalId);
    if (!goal) throw new NotFoundError("Study goal not found");
    return goal;
  }

  function windowFor(goal) {
    // Always the DATABASE deadline and hoursPerDay - never values from the request.
    return calculateStudyWindow({ deadline: goal.deadline, hoursPerDay: goal.hoursPerDay, now: now() });
  }

  async function findReplay(previewId, input) {
    if (!previewId) return null;
    const existing = await StudyPlan.findOne({ previewId });
    if (!existing) return null;
    if (String(existing.goalId) !== input.goalId || existing.generatedPlan !== input.generatedPlan) {
      throw new ConflictError(
        "This preview was already confirmed with different content. Generate a new preview to save another plan.",
        "PREVIEW_ALREADY_USED",
      );
    }
    logger.info(`[plan] confirm replay previewId=${previewId} -> existing plan ${existing._id} (no new document)`);
    return existing;
  }

  return {
    async preview(goalId) {
      const goal = await loadGoal(goalId);
      const window = windowFor(goal); // 400 here means the model is never called
      logger.info(`[plan] preview goal=${goal._id} days=${window.days} budget=${window.availableHours}h (${window.startDate}..${window.endDate})`);

      const { text, check, attempts } = await planner.generatePlan(goal, window);

      logger.info(`[plan] preview ready goal=${goal._id} chars=${text.length} dayHeadings=${check.dayHeadings} plannedHours=${check.plannedHours ?? "n/a"} attempts=${attempts} (no DB write)`);
      return {
        goalId: String(goal._id),
        previewId: randomUUID(),
        subject: goal.subject,
        days: window.days,
        hoursPerDay: window.hoursPerDay,
        availableHours: window.availableHours,
        startDate: window.startDate,
        endDate: window.endDate,
        goalVersion: goal.updatedAt.toISOString(),
        budgetCheck: {
          dayHeadings: check.dayHeadings,
          expectedDays: check.expectedDays,
          missingDays: check.missingDays,
          plannedHours: check.plannedHours,
          availableHours: check.availableHours,
          withinBudget: check.ok,
        },
        generatedPlan: text,
      };
    },

    /**
     * @param {{ goalId: string, goalVersion: string, generatedPlan: string, previewId?: string, days?: number }} input
     * @returns {Promise<{ plan: object, created: boolean }>}
     */
    async confirm(input) {
      const replay = await findReplay(input.previewId, input);
      if (replay) return { plan: replay, created: false };

      const goal = await loadGoal(input.goalId);

      if (goal.updatedAt.getTime() !== new Date(input.goalVersion).getTime()) {
        throw new ConflictError(
          "This goal was edited after the preview was generated. Generate a new preview before confirming.",
          "STALE_PREVIEW",
        );
      }

      const window = windowFor(goal); // deadline may have passed since the preview -> 400
      if (input.days !== undefined && input.days !== window.days) {
        throw new ConflictError(
          `The study window changed since the preview (${input.days} day(s) then, ${window.days} now). Generate a new preview before confirming.`,
          "STALE_PREVIEW",
        );
      }

      let plan;
      try {
        plan = await StudyPlan.create({
          goalId: goal._id,
          title: `AI Study Plan: ${goal.subject}`.slice(0, 120),
          generatedPlan: input.generatedPlan,
          source: "ai",
          tasks: [],
          goalVersion: goal.updatedAt,
          ...(input.previewId ? { previewId: input.previewId } : {}),
        });
      } catch (err) {
        // Two confirms with the same previewId raced past findReplay: the unique index lets only one insert win.
        if (err?.code === 11000 && input.previewId) {
          const winner = await findReplay(input.previewId, input);
          if (winner) return { plan: winner, created: false };
        }
        throw err;
      }
      logger.info(`[db] StudyPlan.create id=${plan._id} goalId=${goal._id} source=ai chars=${plan.generatedPlan.length}${input.previewId ? ` previewId=${input.previewId}` : ""}`);
      return { plan, created: true };
    },
  };
}
