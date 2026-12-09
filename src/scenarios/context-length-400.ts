import type { FaultScenario } from "../types.js";

export const contextLength400Scenario: FaultScenario = {
  id: "context-length-400",
  name: "Context Length Exceeded (HTTP 400)",
  aliases: ["context-length", "400"],
  description: "Returns a provider-authentic HTTP 400 context window exceeded error.",
  execute(ctx) {
    return {
      type: "response",
      payload: ctx.provider.buildError("context_length"),
      summary: "HTTP 400 context_length_exceeded",
    };
  },
};
