import type { FaultScenario } from "../types.js";

export const slowTtftScenario: FaultScenario = {
  id: "slow-ttft",
  name: "Slow Time-To-First-Token (Latency Spike)",
  aliases: ["latency", "ttft"],
  description:
    "Holds response headers for --delay-ms (default 1500ms) before returning a valid response or stream.",
  execute(ctx) {
    const delayMs = ctx.config.delayMs ?? 1500;
    if (ctx.streaming) {
      const plan = ctx.provider.buildMockStream(ctx.model);
      return {
        type: "stream",
        initialDelayMs: delayMs,
        plan: {
          ...plan,
          headers: { ...plan.headers, "x-faultwire-injected": "true" },
          chunks: plan.chunks.map((c) => ({
            data: c.data,
            delayMs: ctx.config.chunkDelayMs ?? 0,
          })),
        },
        summary: `Slow TTFT (${delayMs}ms) + valid SSE stream`,
      };
    }

    const payload = ctx.provider.buildMockSuccess(ctx.model);
    return {
      type: "response",
      delayMs,
      payload: {
        ...payload,
        headers: { ...payload.headers, "x-faultwire-injected": "true" },
      },
      summary: `Slow TTFT (${delayMs}ms) + valid JSON response`,
    };
  },
};
