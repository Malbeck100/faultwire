import type { FaultScenario } from "../types.js";

export const emptyResponseScenario: FaultScenario = {
  id: "empty-response",
  name: "HTTP 200 Empty Completion",
  aliases: ["empty"],
  description:
    "Returns HTTP 200 OK with zero content blocks / empty choices to test empty-reply agent guards.",
  execute(ctx) {
    const empty = ctx.provider.buildEmptyResponse(ctx.model, ctx.streaming);
    if ("chunks" in empty) {
      return {
        type: "stream",
        plan: empty,
        summary: "HTTP 200 empty completion stream",
      };
    }
    return {
      type: "response",
      payload: empty,
      summary: "HTTP 200 empty completion body",
    };
  },
};
