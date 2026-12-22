import { Router } from "express";

export function createProfilesRouter({ profilesController }) {
  const router = Router();
  router.route("/").get(profilesController.list).post(profilesController.create);
  router.get("/:id/reviews", profilesController.listReviews);
  router.get("/:id/practice-sets", profilesController.listPracticeSets);
  return router;
}
