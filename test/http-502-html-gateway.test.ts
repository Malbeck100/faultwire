import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BUILTIN_PROVIDERS,
  getScenario,
  http502HtmlGatewayScenario,
  startFaultProxy,
} from "../src/index.js";

describe("http-502-html-gateway scenario", () => {
  it("resolves by canonical id and aliases", () => {
    assert.equal(getScenario("http-502-html-gateway").id, "http-502-html-gateway");
    assert.equal(getScenario("502").id, "http-502-html-gateway");
    assert.equal(getScenario("html-502").id, "http-502-html-gateway");
    assert.equal(getScenario("bad-gateway").id, "http-502-html-gateway");
  });

  it("returns HTTP 502 with text/html body that fails JSON.parse across providers", () => {
    for (const provider of BUILTIN_PROVIDERS) {
      for (const streaming of [false, true]) {
        const action = http502HtmlGatewayScenario.execute({
          provider,
          method: "POST",
          url: "/v1/messages",
          headers: {},
          bodyText: JSON.stringify({ model: "demo", stream: streaming }),
          streaming,
          model: "demo",
          requestNumber: 1,
          config: {},
        });
        assert.equal(action.type, "response");
        assert.equal(action.payload.status, 502);
        assert.match(action.payload.headers["content-type"] ?? "", /^text\/html/i);
        assert.equal(action.payload.headers["x-faultwire-injected"], "true");
        assert.match(action.payload.body, /<html/i);
        assert.match(action.payload.body, /502 Bad Gateway/);
        assert.throws(() => JSON.parse(action.payload.body), SyntaxError);
      }
    }
  });

  it("serves an HTML 502 page through the fault proxy and recovers on subsequent requests", async () => {
    const proxy = await startFaultProxy({
      provider: "openai",
      scenario: "http-502-html-gateway",
      failFirst: 1,
      offline: true,
      port: 0,
    });
    try {
      const r1 = await fetch(`${proxy.url}/v1/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "gpt-4o", messages: [{ role: "user", content: "hi" }] }),
      });
      assert.equal(r1.status, 502);
      assert.match(r1.headers.get("content-type") ?? "", /^text\/html/i);
      const htmlBody = await r1.text();
      assert.match(htmlBody, /502 Bad Gateway/);
      assert.throws(() => JSON.parse(htmlBody), SyntaxError);

      const r2 = await fetch(`${proxy.url}/v1/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "gpt-4o", messages: [{ role: "user", content: "hi" }] }),
      });
      assert.equal(r2.status, 200);
      const ok = (await r2.json()) as { choices?: unknown[] };
      assert.ok(Array.isArray(ok.choices));
    } finally {
      await proxy.close();
    }
  });
});
