import type { FaultScenario } from "../types.js";

export const rateLimit429Scenario: FaultScenario = {
  id: "rate-limit-429",
  name: "Rate Limit (HTTP 429 + Retry-After)",
  aliases: ["429", "rate-limit"],
  description: "Returns a provider-authentic HTTP 429 rate limit error with Retry-After header.",
  execute(ctx) {
    const retryAfter = ctx.config.retryAfterSeconds ?? 1;
    return {
      type: "response",
      payload: ctx.provider.buildError("rate_limit", { retryAfterSeconds: retryAfter }),
      summary: `HTTP 429 rate_limit (Retry-After: ${retryAfter}s)`,
    };
  },
};
