import StudyPlan from "../models/StudyPlan.js";
import StudyGoal from "../models/StudyGoal.js";

// Course starter manual-plan CRUD, unchanged in behaviour. Changes: logger
// injection for [db] write logs and Mongoose 9's `returnDocument: "after"`.
export function createPlansController({ logger }) {
  return {
    async listPlans(req, res) {
      res.json(await StudyPlan.find().populate("goalId", "subject").sort({ createdAt: -1 }));
    },
    async getPlan(req, res) {
      const plan = await StudyPlan.findById(req.params.id).populate("goalId", "subject");
      if (!plan) return res.status(404).json({ error: "Plan not found" });
      res.json(plan);
    },
    async createPlan(req, res) {
      const { goalId, title, generatedPlan, tasks = [] } = req.body ?? {};
      if (!(await StudyGoal.exists({ _id: goalId }))) return res.status(404).json({ error: "Goal not found" });
      const plan = await StudyPlan.create({ goalId, title, generatedPlan, tasks, source: "manual" });
      logger.info(`[db] StudyPlan.create id=${plan._id} goalId=${goalId} source=manual`);
      res.status(201).json(plan);
    },
    async updatePlan(req, res) {
      const { title, generatedPlan, tasks } = req.body ?? {};
      const updates = Object.fromEntries(Object.entries({ title, generatedPlan, tasks }).filter(([, v]) => v !== undefined));
      const plan = await StudyPlan.findByIdAndUpdate(req.params.id, updates, { returnDocument: "after", runValidators: true });
      if (!plan) return res.status(404).json({ error: "Plan not found" });
      logger.info(`[db] StudyPlan.update id=${plan._id}`);
      res.json(plan);
    },
    async deletePlan(req, res) {
      if (!(await StudyPlan.findByIdAndDelete(req.params.id))) return res.status(404).json({ error: "Plan not found" });
      logger.info(`[db] StudyPlan.delete id=${req.params.id}`);
      res.status(204).end();
    },
  };
}
