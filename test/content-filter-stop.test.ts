import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  anthropicProvider,
  contentFilterStopScenario,
  geminiProvider,
  getScenario,
  ollamaProvider,
  openaiProvider,
  startFaultProxy,
} from "../src/index.js";

describe("content-filter-stop scenario", () => {
  it("resolves by canonical id and aliases", () => {
    assert.equal(getScenario("content-filter-stop").id, "content-filter-stop");
    assert.equal(getScenario("content-filter").id, "content-filter-stop");
    assert.equal(getScenario("safety-stop").id, "content-filter-stop");
    assert.equal(getScenario("refusal").id, "content-filter-stop");
  });

  it("streams partial text then terminates with finish_reason content_filter for OpenAI", () => {
    const action = contentFilterStopScenario.execute({
      provider: openaiProvider,
      method: "POST",
      url: "/v1/chat/completions",
      headers: {},
      bodyText: JSON.stringify({ model: "gpt-4o", stream: true }),
      streaming: true,
      model: "gpt-4o",
      requestNumber: 1,
      config: { chunkDelayMs: 0 },
    });
    assert.equal(action.type, "stream");
    assert.equal(action.plan.status, 200);
    assert.equal(action.plan.headers["x-faultwire-injected"], "true");
    const joined = action.plan.chunks.map((c) => c.data).join("");
    assert.match(joined, /"content":"Here "/);
    assert.match(joined, /"finish_reason":"content_filter"/);
    assert.match(joined, /data: \[DONE\]/);
  });

  it("streams partial text then terminates with stop_reason refusal for Anthropic", () => {
    const action = contentFilterStopScenario.execute({
      provider: anthropicProvider,
      method: "POST",
      url: "/v1/messages",
      headers: {},
      bodyText: JSON.stringify({ model: "claude-sonnet-4-5", stream: true }),
      streaming: true,
      model: "claude-sonnet-4-5",
      requestNumber: 1,
      config: { chunkDelayMs: 0 },
    });
    assert.equal(action.type, "stream");
    const joined = action.plan.chunks.map((c) => c.data).join("");
    assert.match(joined, /event: message_start/);
    assert.match(joined, /"type":"text_delta"/);
    assert.match(joined, /"stop_reason":"refusal"/);
    assert.match(joined, /event: message_stop/);
  });

  it("streams partial text then terminates with finishReason SAFETY for Gemini", () => {
    const action = contentFilterStopScenario.execute({
      provider: geminiProvider,
      method: "POST",
      url: "/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse",
      headers: {},
      bodyText: "{}",
      streaming: true,
      model: "gemini-2.5-flash",
      requestNumber: 1,
      config: { chunkDelayMs: 0 },
    });
    assert.equal(action.type, "stream");
    const joined = action.plan.chunks.map((c) => c.data).join("");
    assert.match(joined, /"text":"Here "/);
    assert.match(joined, /"finishReason":"SAFETY"/);
    assert.match(joined, /"blocked":true/);
  });

  it("streams partial text then terminates with done_reason content_filter for Ollama", () => {
    const action = contentFilterStopScenario.execute({
      provider: ollamaProvider,
      method: "POST",
      url: "/api/chat",
      headers: {},
      bodyText: JSON.stringify({ model: "llama3.2", stream: true }),
      streaming: true,
      model: "llama3.2",
      requestNumber: 1,
      config: { chunkDelayMs: 0 },
    });
    assert.equal(action.type, "stream");
    const lines = action.plan.chunks.map((c) => JSON.parse(c.data.trim()) as { done: boolean; done_reason?: string });
    assert.ok(lines.length >= 3);
    assert.equal(lines[0]?.done, false);
    assert.equal(lines[lines.length - 1]?.done, true);
    assert.equal(lines[lines.length - 1]?.done_reason, "content_filter");
  });

  it("returns provider-native content-filter finish reasons for non-streaming requests", () => {
    const cases = [
      { provider: openaiProvider, match: /"finish_reason":"content_filter"/ },
      { provider: anthropicProvider, match: /"stop_reason":"refusal"/ },
      { provider: geminiProvider, match: /"finishReason":"SAFETY"/ },
      { provider: ollamaProvider, match: /"done_reason":"content_filter"/ },
    ];
    for (const { provider, match } of cases) {
      const action = contentFilterStopScenario.execute({
        provider,
        method: "POST",
        url: "/v1/chat/completions",
        headers: {},
        bodyText: JSON.stringify({ model: "demo", stream: false }),
        streaming: false,
        model: "demo",
        requestNumber: 1,
        config: {},
      });
      assert.equal(action.type, "response");
      assert.equal(action.payload.status, 200);
      assert.match(action.payload.body, match);
    }
  });

  it("streams content-filter-stop through the fault proxy and recovers on subsequent requests", async () => {
    const proxy = await startFaultProxy({
      provider: "openai",
      scenario: "content-filter-stop",
      failFirst: 1,
      offline: true,
      port: 0,
      scenarioConfig: { chunkDelayMs: 0 },
    });
    try {
      const r1 = await fetch(`${proxy.url}/v1/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: "gpt-4o",
          stream: true,
          messages: [{ role: "user", content: "hi" }],
        }),
      });
      assert.equal(r1.status, 200);
      assert.equal(r1.headers.get("x-faultwire-injected"), "true");
      const sseText = await r1.text();
      assert.match(sseText, /"content":"Here "/);
      assert.match(sseText, /"finish_reason":"content_filter"/);

      const r2 = await fetch(`${proxy.url}/v1/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: "gpt-4o",
          stream: false,
          messages: [{ role: "user", content: "hi" }],
        }),
      });
      assert.equal(r2.status, 200);
      const ok = (await r2.json()) as { choices?: Array<{ finish_reason?: string }> };
      assert.equal(ok.choices?.[0]?.finish_reason, "stop");
    } finally {
      await proxy.close();
    }
  });
});
