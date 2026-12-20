import assert from "node:assert/strict";
import { describe, it } from "node:test";
import http from "node:http";
import {
  BUILTIN_PROVIDERS,
  getScenario,
  partialUtf8ChunkScenario,
  startFaultProxy,
} from "../src/index.js";

describe("partial-utf8-chunk", () => {
  for (const provider of BUILTIN_PROVIDERS) {
    it(`preserves ${provider.id} frames while splitting inside 2, 3 and 4 byte characters`, () => {
      const scenario = getScenario("partial-utf8-chunk");
      assert.equal(scenario, partialUtf8ChunkScenario);
      const ctx = {
        provider,
        method: "POST",
        url: "/",
        headers: {},
        bodyText: "{}",
        streaming: true,
        model: "démø",
        requestNumber: 1,
        config: { chunkDelayMs: 0 },
      };
      const action = scenario.execute(ctx);
      assert.equal(action.type, "stream");
      assert.equal(action.plan.headers["Content-Type"], provider.streamContentType);
      const split = action.plan.chunks.filter((chunk) => chunk.split);
      assert.equal(split.length, 3);
      for (const [i, chunk] of split.entries()) {
        assert.equal(chunk.split?.delayMs, 0);
        const bytes = Buffer.from(chunk.data);
        const cut = chunk.split!.atByte;
        assert.equal(bytes[cut - 1], Buffer.from(["é", "漢", "😀"][i]!)[0]);
        const left = bytes.subarray(0, cut);
        const right = bytes.subarray(cut);
        assert.match(left.toString() + right.toString(), /\uFFFD/);
        const decoder = new TextDecoder("utf-8", { fatal: true });
        assert.equal(decoder.decode(left, { stream: true }) + decoder.decode(right), chunk.data);
      }

      const plain = scenario.execute({ ...ctx, streaming: false });
      assert.equal(plain.type, "response");
      assert.equal(plain.payload.status, 200);
      assert.doesNotThrow(() => JSON.parse(plain.payload.body));
    });
  }

  it("writes partial characters over HTTP and finishes the SSE stream", async () => {
    const proxy = await startFaultProxy({
      provider: "openai",
      scenario: "partial-utf8-chunk",
      offline: true,
      port: 0,
      failFirst: 1,
    });
    try {
      const parts = await new Promise<Buffer[]>((resolve, reject) => {
        const req = http.request(`${proxy.url}/v1/chat/completions`, { method: "POST" }, (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("error", reject);
          res.on("end", () => resolve(chunks));
        });
        req.on("error", reject);
        req.end(JSON.stringify({ model: "demo", stream: true }));
      });
      // Read sizes can vary. Check for a broken stateless decode, not a fixed packet count.
      assert.match(parts.map((b) => b.toString()).join(""), /\uFFFD/);
      const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts));
      assert.match(text, /Café .*漢字 .*😀.*data: \[DONE\]/s);
    } finally {
      await proxy.close();
    }
  });
});
