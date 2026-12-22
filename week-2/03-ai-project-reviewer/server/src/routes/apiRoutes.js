import { Router } from "express";

export function createApiRouter({ rubricController, submissionController, reviewController }) {
  const router = Router();

  router.get("/rubrics", rubricController.list);
  router.post("/rubrics", rubricController.create);

  router.get("/submissions", submissionController.list);
  router.post("/submissions", submissionController.create);
  router.post("/submissions/:id/reviews", submissionController.generateReview);
  router.get("/submissions/:id/reviews", submissionController.listReviews);

  router.patch("/reviews/:id/approve", reviewController.approve);

  return router;
}
