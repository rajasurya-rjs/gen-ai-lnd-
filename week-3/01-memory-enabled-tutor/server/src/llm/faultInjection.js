/**
 * Classroom evidence aid, OFF by default (only active when SIMULATE_LLM_FAILURE_MARKER is set).
 *
 * Wraps the real model: if the CURRENT user message contains the marker string,
 * `invoke()` throws before Gemini is called, exactly like a provider outage would.
 * This makes "model failure leaves successful-turn history unchanged" observable
 * in one running process, after real successful turns. It is always labelled as
 * a simulated failure in the evidence; a separate process with an invalid model
 * name is used to show a genuine Gemini error.
 */
export function withSimulatedFailures(llm, { marker, logger }) {
  if (!marker) return llm;
  return {
    async invoke(messages, options) {
      const last = messages.at(-1);
      const text = typeof last?.content === "string" ? last.content : "";
      if (text.includes(marker)) {
        logger?.warn("[llm] SIMULATED provider failure (marker found in current prompt); Gemini not called");
        throw new Error("Simulated provider failure (SIMULATE_LLM_FAILURE_MARKER)");
      }
      return llm.invoke(messages, options);
    },
  };
}
