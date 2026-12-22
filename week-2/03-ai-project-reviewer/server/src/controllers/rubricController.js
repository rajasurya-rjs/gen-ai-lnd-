import { parseOrThrow } from "../core/validation.js";
import { createRubricSchema } from "../schemas/requestSchemas.js";

export function createRubricController({ rubricService }) {
  return {
    async create(req, res) {
      const data = parseOrThrow(createRubricSchema, req.body);
      res.status(201).json(await rubricService.create(data));
    },
    async list(_req, res) {
      res.json(await rubricService.list());
    },
  };
}
