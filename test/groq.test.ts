import assert from "node:assert/strict";
import { it } from "node:test";
import { getProvider, groqProvider, startFaultProxy } from "../src/index.js";

it("keeps OpenAI aliases separate and accepts Groq model IDs", () => {
  assert.equal(getProvider("groq"), groqProvider);
  assert.equal(getProvider("gpt").id, "openai");
  assert.equal(groqProvider.baseUrlEnvVar, "GROQ_BASE_URL");
  assert.equal(groqProvider.extractModel("/", '{"model":"vendor/model"}'), "vendor/model");
  assert.equal(groqProvider.extractModel("/", "bad json"), "llama-3.3-70b-versatile");
});

it("returns a Groq tool validation error and limits retry-after to 429", () => {
  const payload = groqProvider.buildError("tool_use_failed");
  assert.equal(payload.status, 400);
  const { error } = JSON.parse(payload.body);
  assert.equal(error.type, "invalid_request_error");
  assert.equal(error.code, "tool_use_failed");
  assert.equal(typeof error.failed_generation, "string");
  for (const kind of ["context_length", "auth", "server_error", "overloaded"] as const) {
    const reply = groqProvider.buildError(kind);
    assert.equal(new Headers(reply.headers).has("retry-after"), false);
    assert.ok(JSON.parse(reply.body).error.message);
  }
});

it("exposes token exhaustion, then serves an offline SSE retry", async () => {
  const proxy = await startFaultProxy({
    provider: "groq", scenario: "429", offline: true, port: 0, failFirst: 1,
    scenarioConfig: { retryAfterSeconds: 7 },
  });
  try {
    const send = () => fetch(proxy.url + "/openai/v1/chat/completions", {
      method: "POST",
      body: JSON.stringify({ model: "vendor/model", stream: true }),
    });
    const first = await send();
    assert.equal(first.status, 429);
    assert.equal(first.headers.get("retry-after"), "7");
    assert.equal(first.headers.get("x-ratelimit-remaining-tokens"), "0");
    assert.equal(first.headers.get("x-ratelimit-reset-tokens"), "7s");
    assert.ok(Number(first.headers.get("x-ratelimit-remaining-requests")) > 0);
    assert.equal((await first.json()).error.code, "rate_limit_exceeded");
    const retry = await send();
    assert.equal(retry.status, 200);
    assert.equal(retry.headers.has("retry-after"), false);
    assert.ok(Number(retry.headers.get("x-ratelimit-remaining-tokens")) > 0);
    const body = await retry.text();
    assert.match(body, /"model":"vendor\/model"/);
    assert.ok(body.endsWith("data: [DONE]\n\n"));
  } finally {
    await proxy.close();
  }
});

it("uses Chat Completions events on an interrupted completion", async () => {
  const proxy = await startFaultProxy({
    provider: "groq", scenario: "content-filter-stop", offline: true, port: 0,
  });
  try {
    const response = await fetch(proxy.url + "/openai/v1/chat/completions", {
      method: "POST", body: '{"stream":true}',
    });
    const body = await response.text();
    assert.ok(body.includes('"finish_reason":"content_filter"'));
    assert.ok(body.endsWith("data: [DONE]\n\n"));
  } finally {
    await proxy.close();
  }
});
