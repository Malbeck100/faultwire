import assert from "node:assert/strict";
import test from "node:test";
import { getScenario, hallucinatedToolNameScenario, startFaultProxy } from "../src/index.js";
import { anthropicProvider } from "../src/providers/anthropic.js";
import { geminiProvider } from "../src/providers/gemini.js";
import { ollamaProvider } from "../src/providers/ollama.js";
import { openaiProvider } from "../src/providers/openai.js";
import type { ScenarioContext } from "../src/types.js";

function makeCtx(
  provider: ScenarioContext["provider"],
  streaming: boolean,
  toolName?: string,
): ScenarioContext {
  return {
    provider,
    model: "test-model",
    streaming,
    requestNumber: 1,
    method: "POST",
    url: "/v1/chat/completions",
    headers: {},
    bodyText: "{}",
    config: { chunkDelayMs: 0, ...(toolName ? { toolName } : {}) },
  };
}

test("hallucinated-tool-name is registered by id and aliases", () => {
  assert.equal(getScenario("hallucinated-tool-name").id, "hallucinated-tool-name");
  assert.equal(getScenario("hallucinated-tool").id, "hallucinated-tool-name");
  assert.equal(getScenario("unknown-tool").id, "hallucinated-tool-name");
});

test("OpenAI non-streaming and streaming return nonexistent_tool_faultwire tool call", () => {
  const nonStream = hallucinatedToolNameScenario.execute(makeCtx(openaiProvider, false));
  assert.equal(nonStream.type, "response");
  assert.equal(nonStream.payload.status, 200);
  assert.equal(nonStream.payload.headers["x-faultwire-injected"], "true");
  const parsed = JSON.parse(nonStream.payload.body) as {
    choices: Array<{
      finish_reason: string;
      message: {
        content: null;
        tool_calls: Array<{ id: string; type: string; function: { name: string; arguments: string } }>;
      };
    }>;
  };
  assert.equal(parsed.choices[0]?.finish_reason, "tool_calls");
  assert.equal(parsed.choices[0]?.message.content, null);
  const tc = parsed.choices[0]?.message.tool_calls[0];
  assert.equal(tc?.type, "function");
  assert.equal(tc?.function.name, "nonexistent_tool_faultwire");
  assert.deepEqual(JSON.parse(tc?.function.arguments ?? "{}"), { query: "faultwire-check" });

  const stream = hallucinatedToolNameScenario.execute(makeCtx(openaiProvider, true));
  assert.equal(stream.type, "stream");
  assert.equal(stream.plan.headers["x-faultwire-injected"], "true");
  const wire = stream.plan.chunks.map((c) => c.data).join("");
  assert.match(wire, /"name":"nonexistent_tool_faultwire"/);
  assert.match(wire, /"finish_reason":"tool_calls"/);
  assert.match(wire, /data: \[DONE\]/);
});

test("Anthropic non-streaming and streaming return tool_use with nonexistent_tool_faultwire", () => {
  const nonStream = hallucinatedToolNameScenario.execute(makeCtx(anthropicProvider, false));
  assert.equal(nonStream.type, "response");
  assert.equal(nonStream.payload.headers["x-faultwire-injected"], "true");
  const parsed = JSON.parse(nonStream.payload.body) as {
    stop_reason: string;
    content: Array<{ type: string; id: string; name: string; input: Record<string, unknown> }>;
  };
  assert.equal(parsed.stop_reason, "tool_use");
  assert.equal(parsed.content[0]?.type, "tool_use");
  assert.equal(parsed.content[0]?.name, "nonexistent_tool_faultwire");
  assert.deepEqual(parsed.content[0]?.input, { query: "faultwire-check" });

  const stream = hallucinatedToolNameScenario.execute(makeCtx(anthropicProvider, true));
  assert.equal(stream.type, "stream");
  assert.equal(stream.plan.headers["x-faultwire-injected"], "true");
  const wire = stream.plan.chunks.map((c) => c.data).join("");
  assert.match(wire, /event: content_block_start/);
  assert.match(wire, /"name":"nonexistent_tool_faultwire"/);
  assert.match(wire, /event: content_block_delta/);
  assert.match(wire, /"stop_reason":"tool_use"/);
  assert.match(wire, /event: message_stop/);
});

test("Gemini and Ollama return provider-native hallucinated tool calls and support custom toolName", () => {
  const gemini = hallucinatedToolNameScenario.execute(makeCtx(geminiProvider, false, "ghost_lookup"));
  assert.equal(gemini.type, "response");
  assert.equal(gemini.payload.headers["x-faultwire-injected"], "true");
  const gBody = JSON.parse(gemini.payload.body) as {
    candidates: Array<{
      finishReason: string;
      content: { parts: Array<{ functionCall: { name: string; args: Record<string, unknown> } }> };
    }>;
  };
  assert.equal(gBody.candidates[0]?.content.parts[0]?.functionCall.name, "ghost_lookup");
  assert.deepEqual(gBody.candidates[0]?.content.parts[0]?.functionCall.args, {
    query: "faultwire-check",
  });

  const ollamaStream = hallucinatedToolNameScenario.execute(makeCtx(ollamaProvider, true));
  assert.equal(ollamaStream.type, "stream");
  assert.equal(ollamaStream.plan.headers["x-faultwire-injected"], "true");
  const lines = ollamaStream.plan.chunks
    .map((c) => c.data.trim())
    .map((line) => JSON.parse(line) as { done: boolean; message: { tool_calls?: Array<{ function: { name: string } }> } });
  assert.equal(lines[0]?.message.tool_calls?.[0]?.function.name, "nonexistent_tool_faultwire");
  assert.equal(lines[lines.length - 1]?.done, true);
});

test("live proxy injects hallucinated-tool-name then recovers after failFirst", async () => {
  const proxy = await startFaultProxy({
    provider: "openai",
    scenario: "hallucinated-tool-name",
    port: 0,
    offline: true,
    failFirst: 1,
    scenarioConfig: { chunkDelayMs: 0 },
  });

  try {
    const first = await fetch(`${proxy.url}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        stream: false,
        messages: [{ role: "user", content: "Run a tool" }],
      }),
    });
    assert.equal(first.status, 200);
    assert.equal(first.headers.get("x-faultwire-injected"), "true");
    const firstJson = (await first.json()) as {
      choices: Array<{
        finish_reason: string;
        message: { tool_calls: Array<{ function: { name: string } }> };
      }>;
    };
    assert.equal(firstJson.choices[0]?.finish_reason, "tool_calls");
    assert.equal(firstJson.choices[0]?.message.tool_calls[0]?.function.name, "nonexistent_tool_faultwire");

    const second = await fetch(`${proxy.url}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        stream: false,
        messages: [{ role: "user", content: "Retry after unknown tool error" }],
      }),
    });
    assert.equal(second.status, 200);
    assert.equal(second.headers.get("x-faultwire-injected"), null);

    const stats = proxy.stats();
    assert.equal(stats.faultsInjected, 1);
    assert.equal(stats.passedThrough, 1);
  } finally {
    await proxy.close();
  }
});
