import { parseOrThrow } from "../core/validation.js";
import { careerRequestSchema } from "../schemas/careerSchemas.js";

export function createCareerController({ careerService }) {
  return {
    async analyze(req, res) {
      const profile = parseOrThrow(careerRequestSchema, req.body);
      const response = await careerService.analyze(profile);
      res.status(200).json({ response });
    },
  };
}
