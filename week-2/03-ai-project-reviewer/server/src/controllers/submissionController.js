import { assertObjectId, parseOrThrow } from "../core/validation.js";
import { createSubmissionSchema } from "../schemas/requestSchemas.js";

export function createSubmissionController({ submissionService, reviewService }) {
  return {
    async create(req, res) {
      const data = parseOrThrow(createSubmissionSchema, req.body);
      res.status(201).json(await submissionService.create(data));
    },
    async list(_req, res) {
      res.json(await submissionService.list());
    },
    /** POST /api/submissions/:id/reviews - id validated (400) before any lookup or model call. */
    async generateReview(req, res) {
      const id = assertObjectId(req.params.id, "submissionId");
      res.status(201).json(await reviewService.generateDraft(id));
    },
    async listReviews(req, res) {
      const id = assertObjectId(req.params.id, "submissionId");
      res.json(await reviewService.listForSubmission(id));
    },
  };
}
