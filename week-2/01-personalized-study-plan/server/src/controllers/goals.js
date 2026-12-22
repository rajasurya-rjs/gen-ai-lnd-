import StudyGoal from "../models/StudyGoal.js";
import StudyPlan from "../models/StudyPlan.js";

// Course starter CRUD, unchanged in behaviour. Changes: logger injection for
// [db] write logs, and Mongoose 9's `returnDocument: "after"` instead of `new: true`.
function fields(body = {}) {
  const { subject, topics, deadline, hoursPerDay, proficiency, status } = body;
  return Object.fromEntries(
    Object.entries({ subject, topics, deadline, hoursPerDay, proficiency, status }).filter(([, v]) => v !== undefined),
  );
}

export function createGoalsController({ logger }) {
  return {
    async listGoals(req, res) {
      res.json(await StudyGoal.find().sort({ createdAt: -1 }));
    },
    async createGoal(req, res) {
      const goal = await StudyGoal.create(fields(req.body));
      logger.info(`[db] StudyGoal.create id=${goal._id} subject="${goal.subject}"`);
      res.status(201).json(goal);
    },
    async updateGoal(req, res) {
      const goal = await StudyGoal.findByIdAndUpdate(req.params.id, fields(req.body), {
        returnDocument: "after",
        runValidators: true,
      });
      if (!goal) return res.status(404).json({ error: "Goal not found" });
      logger.info(`[db] StudyGoal.update id=${goal._id} updatedAt=${goal.updatedAt.toISOString()}`);
      res.json(goal);
    },
    async deleteGoal(req, res) {
      if (await StudyPlan.exists({ goalId: req.params.id })) {
        return res.status(409).json({ error: "Delete associated plans first" });
      }
      const goal = await StudyGoal.findByIdAndDelete(req.params.id);
      if (!goal) return res.status(404).json({ error: "Goal not found" });
      logger.info(`[db] StudyGoal.delete id=${goal._id}`);
      res.status(204).end();
    },
  };
}
