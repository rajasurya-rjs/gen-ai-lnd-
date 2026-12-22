import { parseOrThrow } from "../core/validation.js";
import { GoneError } from "../core/errors.js";
import { previewSchema, confirmSchema } from "../schemas/aiPlanSchemas.js";

/** HTTP layer for the AI plan workflow. Validation first (400 before any DB or model work). */
export function createAiPlanController({ aiPlanService }) {
  return {
    // POST /api/plans/preview -> 200 draft, nothing saved
    async preview(req, res) {
      const { goalId } = parseOrThrow(previewSchema, req.body);
      const draft = await aiPlanService.preview(goalId);
      res.set("Cache-Control", "no-store");
      res.status(200).json(draft);
    },

    // POST /api/plans/confirm -> 201 saved plan (200 + Idempotent-Replay when the same preview was already saved)
    async confirm(req, res) {
      const input = parseOrThrow(confirmSchema, req.body);
      const { plan, created } = await aiPlanService.confirm(input);
      if (!created) res.set("Idempotent-Replay", "true");
      res.status(created ? 201 : 200).json(plan);
    },

    // POST /api/plans/generate (the starter's coupled generate-and-save endpoint) is retired.
    generateRetired() {
      throw new GoneError(
        "POST /api/plans/generate was replaced by POST /api/plans/preview (generate, no save) and POST /api/plans/confirm (save the approved draft).",
      );
    },
  };
}
