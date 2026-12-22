import { assertObjectId, parseOrThrow } from "../core/validation.js";
import { approveReviewSchema } from "../schemas/requestSchemas.js";

export function createReviewController({ reviewService }) {
  return {
    /** PATCH /api/reviews/:id/approve - id and body validated before any read or write. */
    async approve(req, res) {
      const id = assertObjectId(req.params.id, "reviewId");
      const { finalFeedback } = parseOrThrow(approveReviewSchema, req.body);
      res.json(await reviewService.approve(id, finalFeedback));
    },
  };
}
