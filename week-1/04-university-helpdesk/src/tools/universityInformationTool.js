import { tool } from "langchain";
import * as z from "zod";
import { getUniversityInformation } from "./universityLookup.js";

/**
 * LangChain tool wrapping the plain lookup. The LLM sees the name,
 * description and schema; LangChain validates the arguments with zod and then
 * runs the callback here on the server.
 */
export const universityInformationTool = tool(
  async ({ topic }) => JSON.stringify(getUniversityInformation(topic)),
  {
    name: "get_university_information",
    description:
      "Look up the university's official policy or date for ONE topic. Known topics: attendance, examination, fees, library, assignments, scholarship. " +
      "Call it once per topic; call it several times when a question covers several topics. Returns { found, topic, information } or { found: false, availableTopics }.",
    schema: z.object({
      topic: z
        .string()
        .trim()
        .min(1)
        .max(100)
        .describe("A single topic keyword such as 'attendance', 'examination', 'fees', 'library', 'assignments' or 'scholarship'"),
    }),
  }
);
