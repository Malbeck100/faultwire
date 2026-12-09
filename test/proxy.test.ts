import assert from "node:assert/strict";
import http from "node:http";
import { describe, it } from "node:test";
import { startFaultProxy } from "../src/index.js";

describe("HTTP/SSE fault-injection proxy", () => {
  it("injects Anthropic 529 for failFirst=2 then returns mock 200 offline + exposes stats/reset", async () => {
    const proxy = await startFaultProxy({
      provider: "anthropic",
      scenario: "overloaded-529",
      port: 0,
      offline: true,
      failFirst: 2,
      scenarioConfig: { retryAfterSeconds: 3 },
    });

    try {
      const r1 = await fetch(`${proxy.url}/v1/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "claude-sonnet-4-5", messages: [] }),
      });
      assert.equal(r1.status, 529);
      assert.equal(r1.headers.get("retry-after"), "3");
      const b1 = (await r1.json()) as { error: { type: string } };
      assert.equal(b1.error.type, "overloaded_error");

      const r2 = await fetch(`${proxy.url}/v1/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "claude-sonnet-4-5", messages: [] }),
      });
      assert.equal(r2.status, 529);

      const r3 = await fetch(`${proxy.url}/v1/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "claude-sonnet-4-5", messages: [] }),
      });
      assert.equal(r3.status, 200);
      const b3 = (await r3.json()) as { type: string; content: Array<{ text: string }> };
      assert.equal(b3.type, "message");
      assert.ok(b3.content[0]?.text.includes("faultwire"));

      const statsRes = await fetch(`${proxy.url}/_faultwire/stats`);
      const stats = (await statsRes.json()) as {
        totalRequests: number;
        faultsInjected: number;
        passedThrough: number;
      };
      assert.equal(stats.totalRequests, 3);
      assert.equal(stats.faultsInjected, 2);
      assert.equal(stats.passedThrough, 1);

      await fetch(`${proxy.url}/_faultwire/reset`, { method: "POST" });
      assert.equal(proxy.stats().totalRequests, 0);
    } finally {
      await proxy.close();
    }
  });

  it("abruptly tears down TCP connection mid-SSE stream in sse-drop-mid-stream", async () => {
    const proxy = await startFaultProxy({
      provider: "openai",
      scenario: "sse-drop-mid-stream",
      port: 0,
      offline: true,
      scenarioConfig: { dropAfterChunks: 2, chunkDelayMs: 5 },
    });

    try {
      let sawError = false;
      let receivedPrefix = "";
      try {
        const res = await fetch(`${proxy.url}/v1/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model: "gpt-4o-mini", stream: true }),
        });
        assert.equal(res.status, 200);
        const reader = res.body!.getReader();
        const decoder = new TextDecoder();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          receivedPrefix += decoder.decode(value, { stream: true });
        }
      } catch {
        sawError = true;
      }

      // Either fetch throws on premature TCP close OR the stream terminates without [DONE]
      assert.ok(
        sawError || !receivedPrefix.includes("[DONE]"),
        "Expected premature stream drop without [DONE]",
      );
      assert.ok(receivedPrefix.includes("chat.completion.chunk"));
    } finally {
      await proxy.close();
    }
  });

  it("emits unparseable truncated tool arguments JSON in truncated-tool-json", async () => {
    const proxy = await startFaultProxy({
      provider: "anthropic",
      scenario: "truncated-tool-json",
      port: 0,
      offline: true,
      scenarioConfig: { toolName: "fetch_url" },
    });

    try {
      const res = await fetch(`${proxy.url}/v1/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "claude-sonnet-4-5", stream: true }),
      });
      assert.equal(res.status, 200);
      const sseText = await res.text();
      assert.ok(sseText.includes("fetch_url"));
      const deltaLine = sseText
        .split("\n")
        .find((line) => line.startsWith("data: ") && line.includes("input_json_delta"));
      assert.ok(deltaLine);
      const parsedFrame = JSON.parse(deltaLine.slice("data: ".length)) as {
        delta: { partial_json: string };
      };
      assert.throws(() => JSON.parse(parsedFrame.delta.partial_json));
    } finally {
      await proxy.close();
    }
  });

  it("enforces slow-ttft latency delay", async () => {
    const proxy = await startFaultProxy({
      provider: "ollama",
      scenario: "slow-ttft",
      port: 0,
      offline: true,
      scenarioConfig: { delayMs: 120 },
    });

    try {
      const t0 = performance.now();
      const res = await fetch(`${proxy.url}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "llama3.2", stream: false }),
      });
      const elapsed = performance.now() - t0;
      assert.equal(res.status, 200);
      assert.ok(elapsed >= 100, `Expected >= 100ms delay, got ${elapsed}ms`);
    } finally {
      await proxy.close();
    }
  });

  it("forwards non-faulted requests to a live upstream server cleanly", async () => {
    const upstream = http.createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "application/json", "x-upstream-seen": req.url ?? "" });
      res.end(JSON.stringify({ upstream: true }));
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (upstream.address() as { port: number }).port;

    const proxy = await startFaultProxy({
      provider: "openai",
      scenario: "rate-limit-429",
      port: 0,
      offline: false,
      upstream: `http://127.0.0.1:${upstreamPort}`,
      failFirst: 1,
    });

    try {
      const first = await fetch(`${proxy.url}/v1/chat/completions`, { method: "POST", body: "{}" });
      assert.equal(first.status, 429);

      const second = await fetch(`${proxy.url}/v1/chat/completions`, { method: "POST", body: "{}" });
      assert.equal(second.status, 200);
      assert.equal(second.headers.get("x-upstream-seen"), "/v1/chat/completions");
      assert.deepEqual(await second.json(), { upstream: true });
    } finally {
      await proxy.close();
      await new Promise<void>((resolve) => upstream.close(() => resolve()));
    }
  });

  it("intercepts a live upstream SSE stream mid-flight and drops TCP after N real frames", async () => {
    const upstream = http.createServer(async (_req, res) => {
      res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
      for (let i = 1; i <= 6; i++) {
        if (res.destroyed) break;
        res.write(`data: {"chunk":"real-upstream-${i}"}\n\n`);
        await new Promise((r) => setTimeout(r, 15));
      }
      if (!res.destroyed) {
        res.write("data: [DONE]\n\n");
        res.end();
      }
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (upstream.address() as { port: number }).port;

    const proxy = await startFaultProxy({
      provider: "openai",
      scenario: "sse-drop-mid-stream",
      port: 0,
      offline: false,
      upstream: `http://127.0.0.1:${upstreamPort}`,
      scenarioConfig: { dropAfterChunks: 2 },
    });

    try {
      let received = "";
      let sawError = false;
      try {
        const res = await fetch(`${proxy.url}/v1/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model: "gpt-4o", stream: true }),
        });
        assert.equal(res.status, 200);
        assert.equal(res.headers.get("x-faultwire-injected"), "true");
        const reader = res.body!.getReader();
        const decoder = new TextDecoder();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          received += decoder.decode(value, { stream: true });
        }
      } catch {
        sawError = true;
      }

      assert.ok(received.includes("real-upstream-1"), "Expected real upstream frame 1");
      assert.ok(received.includes("real-upstream-2"), "Expected real upstream frame 2");
      assert.ok(!received.includes("real-upstream-5"), "Expected stream to stop before frame 5");
      assert.ok(sawError || !received.includes("[DONE]"), "Expected premature termination without [DONE]");
    } finally {
      await proxy.close();
      await new Promise<void>((resolve) => upstream.close(() => resolve()));
    }
  });
});
