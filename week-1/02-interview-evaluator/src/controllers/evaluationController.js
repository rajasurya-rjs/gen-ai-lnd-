import { parseOrThrow } from "../core/validation.js";
import { evaluateRequestSchema } from "../schemas/evaluationSchemas.js";

export function createEvaluationController({ evaluationService }) {
  return {
    async evaluate(req, res) {
      const input = parseOrThrow(evaluateRequestSchema, req.body);
      const response = await evaluationService.evaluate(input);
      res.status(200).json({ response });
    },
  };
}
