import type { FaultScenario } from "../types.js";

export const auth401Scenario: FaultScenario = {
  id: "auth-401",
  name: "Invalid API Key (HTTP 401)",
  aliases: ["401", "auth"],
  description: "Returns a provider-authentic HTTP 401 authentication error.",
  execute(ctx) {
    return {
      type: "response",
      payload: ctx.provider.buildError("auth"),
      summary: "HTTP 401 authentication_error",
    };
  },
};
