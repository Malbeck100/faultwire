import type { FaultScenario } from "../types.js";

export const partialUtf8ChunkScenario: FaultScenario = {
  id: "partial-utf8-chunk",
  name: "Partial UTF-8 Chunk",
  description: "Split valid UTF-8 characters across writes in an otherwise complete stream.",
  execute(ctx) {
    if (!ctx.streaming) {
      const payload = ctx.provider.buildMockSuccess(ctx.model);
      return {
        type: "response",
        payload: {
          ...payload,
          headers: { ...payload.headers, "x-faultwire-injected": "true" },
        },
        summary: "Non-streaming request: normal mock response without byte splits",
      };
    }

    const tokens = ["Café ", "漢字 ", "😀"];
    const plan = ctx.provider.buildMockStream(ctx.model, tokens);
    const delayMs = ctx.config.chunkDelayMs ?? 10;
    const chunks = plan.chunks.map((chunk) => {
      // Search the serialized frame, since the provider adds its own prefix and metadata.
      const token = tokens.find((text) => chunk.data.includes(JSON.stringify(text)));
      if (!token) return chunk;
      const start = chunk.data.indexOf(JSON.stringify(token)) + 1;
      const index = start + token.search(/[^\x00-\x7f]/);
      const atByte = Buffer.byteLength(chunk.data.slice(0, index)) + 1;
      return { ...chunk, split: { atByte, delayMs } };
    });
    return {
      type: "stream",
      plan: {
        ...plan,
        headers: { ...plan.headers, "x-faultwire-injected": "true" },
        chunks,
      },
      summary: "Split UTF-8 code points across HTTP writes",
    };
  },
};
