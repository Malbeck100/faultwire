import type { FaultScenario } from "../types.js";

export const slowChunkDripScenario: FaultScenario = {
  id: "slow-chunk-drip",
  name: "Slow Chunk Drip",
  description:
    "Starts a valid stream immediately, then spaces out chunks by --chunk-delay-ms (default 500ms).",
  execute(ctx) {
    if (!ctx.streaming) {
      const payload = ctx.provider.buildMockSuccess(ctx.model);
      return {
        type: "response",
        payload: {
          ...payload,
          headers: { ...payload.headers, "x-faultwire-injected": "true" },
        },
        summary: "No chunks to delay for a non-streaming request",
      };
    }

    const delayMs = ctx.config.chunkDelayMs ?? 500;
    const plan = ctx.provider.buildMockStream(ctx.model);
    return {
      type: "stream",
      plan: {
        ...plan,
        headers: { ...plan.headers, "x-faultwire-injected": "true" },
        // The first write flushes the HTTP headers. Only delay subsequent chunks.
        chunks: plan.chunks.map((chunk, index) => ({
          ...chunk,
          delayMs: index === 0 ? 0 : delayMs,
        })),
      },
      summary: `Slow chunk drip (${delayMs}ms between chunks)`,
    };
  },
};
