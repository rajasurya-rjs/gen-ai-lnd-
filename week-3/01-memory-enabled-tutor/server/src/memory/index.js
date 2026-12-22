import { createStatelessMemory } from "./statelessMemory.js";
import { createArrayMemory } from "./arrayMemory.js";
import { createMemoryService } from "./memoryService.js";

/** Picks the memory stage selected by MEMORY_MODE (stateless | array | map). */
export function createMemoryForMode(mode, { logger } = {}) {
  switch (mode) {
    case "stateless":
      return createStatelessMemory();
    case "array":
      return createArrayMemory({ logger });
    case "map":
      return createMemoryService();
    default:
      throw new Error(`Unknown MEMORY_MODE: ${mode}`);
  }
}
