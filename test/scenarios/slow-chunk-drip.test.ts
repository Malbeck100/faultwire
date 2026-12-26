import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BUILTIN_PROVIDERS, slowChunkDripScenario, startFaultProxy } from "../../src/index.js";

describe("Slow Chunk Drip scenario", () => {
  for (const provider of BUILTIN_PROVIDERS) {
    const context = {
      provider,
      method: "POST",
      url: "/v1/messages",
      headers: {},
      bodyText: "{}",
      model: "demo",
      requestNumber: 1,
    };

    it(`paces ${provider.id} chunks without delaying the first write`, () => {
      for (const chunkDelayMs of [undefined, 0, 75]) {
        const action = slowChunkDripScenario.execute({
          ...context,
          streaming: true,
          config: { chunkDelayMs },
        });
        assert.equal(action.type, "stream");
        assert.equal(action.initialDelayMs ?? 0, 0);
        const { chunks, status, headers } = action.plan;
        assert.equal(status, 200);
        assert.equal(headers["x-faultwire-injected"], "true");
        assert.ok(chunks.length > 1);
        assert.equal(chunks[0]!.delayMs, 0);
        for (const chunk of chunks.slice(1)) {
          assert.equal(chunk.delayMs, chunkDelayMs ?? 500);
        }
      }
    });

    it(`keeps non-streaming ${provider.id} responses as JSON`, () => {
      const action = slowChunkDripScenario.execute({ ...context, streaming: false, config: {} });
      assert.equal(action.type, "response");
      assert.equal(action.payload.status, 200);
      assert.doesNotThrow(() => JSON.parse(action.payload.body));
    });
  }

  it("delivers a paced, complete SSE response through the offline proxy", async () => {
    const proxy = await startFaultProxy({
      provider: "openai",
      scenario: "slow-chunk-drip",
      port: 0,
      offline: true,
      failFirst: 1,
      scenarioConfig: { chunkDelayMs: 30 },
    });
    try {
      const start = performance.now();
      const response = await fetch(`${proxy.url}/v1/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "demo", stream: true }),
      });
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);
      const body = await response.text();
      assert.match(body, /Hello /);
      assert.ok(body.trimEnd().endsWith("data: [DONE]"));
      assert.ok(performance.now() - start >= 90);
    } finally {
      await proxy.close();
    }
  });
});
