#!/usr/bin/env node
/**
 * Scaffolds a new LLM provider adapter + contract test file.
 * Usage: npm run new-provider -- <provider-id>
 * Example: npm run new-provider -- groq
 */
import fs from "node:fs";
import path from "node:path";

const id = process.argv[2];
if (!id || !/^[a-z0-9][a-z0-9-]*$/.test(id)) {
  console.error("Usage: npm run new-provider -- <lowercase-provider-id>");
  console.error("Example: npm run new-provider -- groq");
  process.exit(1);
}

const camel = id.replace(/-([a-z0-9])/g, (_, ch) => ch.toUpperCase());
const displayName = id
  .split("-")
  .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
  .join(" ");

const providerPath = path.resolve("src", "providers", `${id}.ts`);
const testDir = path.resolve("test", "providers");
const testPath = path.resolve(testDir, `${id}.test.ts`);

if (fs.existsSync(providerPath)) {
  console.error(`Provider file already exists: ${providerPath}`);
  process.exit(1);
}

const providerTemplate = `import type { HttpPayload, LlmProvider, ProviderErrorKind, StreamPlan } from "../types.js";

function parseJsonSafe(text: string): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

export const ${camel}Provider: LlmProvider = {
  id: "${id}",
  name: "${displayName}",
  defaultUpstream: "https://api.example.com",
  baseUrlEnvVar: "${id.toUpperCase().replace(/-/g, "_")}_BASE_URL",
  docsUrl: "https://example.com/docs/errors",
  streamContentType: "text/event-stream; charset=utf-8",

  isStreamingRequest(_url: string, bodyText: string): boolean {
    return parseJsonSafe(bodyText)?.["stream"] === true;
  },

  extractModel(_url: string, bodyText: string): string {
    const model = parseJsonSafe(bodyText)?.["model"];
    return typeof model === "string" && model.length > 0 ? model : "${id}-default";
  },

  buildError(kind: ProviderErrorKind, opts): HttpPayload {
    const statusMap: Record<ProviderErrorKind, number> = {
      rate_limit: 429,
      overloaded: 503,
      context_length: 400,
      auth: 401,
      server_error: 500,
    };
    const status = statusMap[kind];
    return {
      status,
      headers: {
        "Content-Type": "application/json",
        "x-faultwire-injected": "true",
        ...(kind === "rate_limit" || kind === "overloaded"
          ? { "Retry-After": String(opts?.retryAfterSeconds ?? 1) }
          : {}),
      },
      body: JSON.stringify({
        error: {
          type: kind,
          message: opts?.message ?? \`${displayName} \${kind} error (injected by faultwire)\`,
        },
      }),
    };
  },

  buildMockSuccess(model: string, text = "Hello from faultwire mock ${displayName} response."): HttpPayload {
    return {
      status: 200,
      headers: { "Content-Type": "application/json", "x-faultwire-mock": "true" },
      body: JSON.stringify({ model, output: text }),
    };
  },

  buildMockStream(model: string, tokens = ["Hello ", "from ", "faultwire."]): StreamPlan {
    return {
      status: 200,
      headers: { "Content-Type": this.streamContentType, "x-faultwire-mock": "true" },
      chunks: [
        ...tokens.map((t) => ({ data: \`data: \${JSON.stringify({ model, delta: t })}\\n\\n\` })),
        { data: "data: [DONE]\\n\\n" },
      ],
    };
  },

  buildEmptyResponse(model: string, streaming: boolean): HttpPayload | StreamPlan {
    if (!streaming) {
      return {
        status: 200,
        headers: { "Content-Type": "application/json", "x-faultwire-injected": "true" },
        body: JSON.stringify({ model, output: "" }),
      };
    }
    return {
      status: 200,
      headers: { "Content-Type": this.streamContentType, "x-faultwire-injected": "true" },
      chunks: [{ data: "data: [DONE]\\n\\n" }],
    };
  },

  buildTruncatedToolStream(model: string, toolName = "read_file"): StreamPlan {
    return {
      status: 200,
      headers: { "Content-Type": this.streamContentType, "x-faultwire-injected": "true" },
      chunks: [
        {
          data: \`data: \${JSON.stringify({
            model,
            tool_call: { name: toolName, arguments: '{"path": "/etc/con' },
          })}\\n\\n\`,
        },
        { data: "data: [DONE]\\n\\n" },
      ],
    };
  },
};
`;

const testTemplate = `import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ${camel}Provider } from "../../src/providers/${id}.js";

describe("${displayName} provider adapter", () => {
  it("builds authentic error envelopes and mock streams", () => {
    const rateLimit = ${camel}Provider.buildError("rate_limit", { retryAfterSeconds: 2 });
    assert.equal(rateLimit.status, 429);
    assert.equal(rateLimit.headers["Retry-After"], "2");
    assert.doesNotThrow(() => JSON.parse(rateLimit.body));

    const stream = ${camel}Provider.buildMockStream("demo-model");
    assert.equal(stream.status, 200);
    assert.ok(stream.chunks.length >= 2);
  });
});
`;

fs.mkdirSync(testDir, { recursive: true });
fs.writeFileSync(providerPath, providerTemplate, "utf8");
fs.writeFileSync(testPath, testTemplate, "utf8");
console.log(`Created src/providers/${id}.ts and test/providers/${id}.test.ts`);
console.log(`Register ${camel}Provider in src/providers/index.ts & src/index.ts, then run: npm test`);
