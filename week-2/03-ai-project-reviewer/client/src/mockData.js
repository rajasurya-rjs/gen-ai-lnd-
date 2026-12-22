/** Synthetic mock rubric used to prefill the "New rubric" form (same as server/scripts/syntheticData.js). */
export const MOCK_RUBRIC = {
  title: "Week 4 - Task Tracker REST API",
  assignmentInstructions:
    "Build a small Express REST API for a task tracker with POST /tasks and GET /tasks. Validate request bodies, return " +
    "meaningful HTTP status codes and JSON errors, handle failures centrally, and organise the code into routes, " +
    "controllers and services. Submit a short summary of what you built plus the most relevant code excerpt.",
  criteria: [
    { name: "Functionality", description: "The endpoints described in the instructions exist and behave as specified (create and list tasks)." },
    { name: "Validation", description: "Request bodies are validated before use; invalid input is rejected with HTTP 400 and a clear message." },
    { name: "Error handling", description: "Failures (bad input, missing records, unexpected errors) are handled centrally and return appropriate status codes without crashing or leaking internals." },
    { name: "Code organization", description: "Code is split into clear layers (routes, controllers, services/models) with readable names and no duplicated logic." },
  ],
};
