import type { FaultScenario } from "../types.js";

export const overloaded529Scenario: FaultScenario = {
  id: "overloaded-529",
  name: "Upstream Overloaded (HTTP 529 / 503)",
  aliases: ["529", "overloaded", "503"],
  description: "Returns Anthropic HTTP 529 overloaded_error or provider-equivalent 503 overload response.",
  execute(ctx) {
    const retryAfter = ctx.config.retryAfterSeconds ?? 2;
    const payload = ctx.provider.buildError("overloaded", { retryAfterSeconds: retryAfter });
    return {
      type: "response",
      payload,
      summary: `HTTP ${payload.status} overloaded (Retry-After: ${retryAfter}s)`,
    };
  },
};
