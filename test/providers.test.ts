import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BUILTIN_PROVIDERS,
  getProvider,
  listProviders,
  type ProviderErrorKind,
} from "../src/index.js";

const ERROR_KINDS: ProviderErrorKind[] = [
  "rate_limit",
  "overloaded",
  "context_length",
  "auth",
  "server_error",
];

describe("Provider registry & universal contract", () => {
  it("lists all built-in providers dynamically and resolves aliases", () => {
    const ids = listProviders().map((p) => p.id);
    assert.deepEqual(
      ids,
      BUILTIN_PROVIDERS.map((p) => p.id),
    );
    assert.equal(getProvider("claude").id, "anthropic");
    assert.equal(getProvider("gpt").id, "openai");
    assert.equal(getProvider("google").id, "gemini");
    assert.throws(() => getProvider("nonexistent"), /Unknown LLM provider/);
  });

  for (const provider of BUILTIN_PROVIDERS) {
    describe(`Provider contract: ${provider.id}`, () => {
      it("builds valid JSON error envelopes for every error kind", () => {
        for (const kind of ERROR_KINDS) {
          const payload = provider.buildError(kind, { retryAfterSeconds: 3 });
          assert.ok(payload.status >= 400 && payload.status < 600);
          assert.doesNotThrow(() => JSON.parse(payload.body));
          assert.equal(payload.headers["x-faultwire-injected"], "true");
        }
      });

      it("builds valid JSON mock success and stream plans", () => {
        const ok = provider.buildMockSuccess("test-model", "hello");
        assert.equal(ok.status, 200);
        assert.doesNotThrow(() => JSON.parse(ok.body));

        const stream = provider.buildMockStream("test-model", ["a", "b"]);
        assert.equal(stream.status, 200);
        assert.ok(stream.chunks.length >= 2);
      });

      it("builds empty responses (non-streaming & streaming) and truncated tool streams", () => {
        const emptySync = provider.buildEmptyResponse("test-model", false);
        assert.ok("body" in emptySync);
        assert.doesNotThrow(() => JSON.parse(emptySync.body));

        const emptyStream = provider.buildEmptyResponse("test-model", true);
        assert.ok("chunks" in emptyStream);
        assert.ok(emptyStream.chunks.length >= 1);

        const trunc = provider.buildTruncatedToolStream("test-model", "read_file");
        assert.equal(trunc.status, 200);
        assert.ok(trunc.chunks.length >= 1);
        assert.ok(trunc.chunks.some((c) => c.data.includes("read_file")));
      });
    });
  }
});
