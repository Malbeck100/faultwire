import type { FaultScenario } from "../types.js";

export const sseDropMidStreamScenario: FaultScenario = {
  id: "sse-drop-mid-stream",
  name: "Mid-Stream SSE / NDJSON TCP Drop",
  aliases: ["sse-drop", "stream-drop"],
  description:
    "Streams the first N valid SSE/NDJSON chunks, then abruptly destroys the TCP socket mid-generation.",
  execute(ctx) {
    const full = ctx.provider.buildMockStream(ctx.model, [
      "Thinking ",
      "through ",
      "your ",
      "request ",
      "before ",
      "disconnecting...",
    ]);
    const keep = Math.max(1, Math.min(ctx.config.dropAfterChunks ?? 3, full.chunks.length - 1));
    return {
      type: "stream",
      plan: {
        status: full.status,
        headers: { ...full.headers, "x-faultwire-injected": "true" },
        chunks: full.chunks.slice(0, keep).map((c) => ({
          data: c.data,
          delayMs: ctx.config.chunkDelayMs ?? 10,
        })),
        abruptClose: true,
      },
      summary: `Stream truncated + TCP socket reset after ${keep} chunks`,
    };
  },
};
