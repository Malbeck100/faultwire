#!/usr/bin/env node
/**
 * Scaffolds a new HTTP/SSE fault scenario + unit test file.
 * Usage: npm run new-scenario -- <scenario-id>
 * Example: npm run new-scenario -- partial-utf8-chunk
 */
import fs from "node:fs";
import path from "node:path";

const id = process.argv[2];
if (!id || !/^[a-z0-9][a-z0-9-]*$/.test(id)) {
  console.error("Usage: npm run new-scenario -- <lowercase-scenario-id>");
  console.error("Example: npm run new-scenario -- partial-utf8-chunk");
  process.exit(1);
}

const camel = id.replace(/-([a-z0-9])/g, (_, ch) => ch.toUpperCase());
const displayName = id
  .split("-")
  .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
  .join(" ");

const scenarioPath = path.resolve("src", "scenarios", `${id}.ts`);
const testDir = path.resolve("test", "scenarios");
const testPath = path.resolve(testDir, `${id}.test.ts`);

if (fs.existsSync(scenarioPath)) {
  console.error(`Scenario file already exists: ${scenarioPath}`);
  process.exit(1);
}

const scenarioTemplate = `import type { FaultScenario } from "../types.js";

export const ${camel}Scenario: FaultScenario = {
  id: "${id}",
  name: "${displayName}",
  description: "TODO: Describe the failure mode this scenario reproduces.",
  execute(ctx) {
    return {
      type: "response",
      payload: ctx.provider.buildError("server_error"),
      summary: "TODO: summarize injected fault",
    };
  },
};
`;

const testTemplate = `import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { anthropicProvider } from "../../src/providers/anthropic.js";
import { ${camel}Scenario } from "../../src/scenarios/${id}.js";

describe("${displayName} scenario", () => {
  it("produces a valid fault action", () => {
    const action = ${camel}Scenario.execute({
      provider: anthropicProvider,
      method: "POST",
      url: "/v1/messages",
      headers: {},
      bodyText: JSON.stringify({ model: "claude-sonnet-4-5", stream: true }),
      streaming: true,
      model: "claude-sonnet-4-5",
      requestNumber: 1,
      config: {},
    });
    assert.ok(action.summary.length > 0);
  });
});
`;

fs.mkdirSync(testDir, { recursive: true });
fs.writeFileSync(scenarioPath, scenarioTemplate, "utf8");
fs.writeFileSync(testPath, testTemplate, "utf8");
console.log(`Created src/scenarios/${id}.ts and test/scenarios/${id}.test.ts`);
console.log(`Register ${camel}Scenario in src/scenarios/index.ts & src/index.ts, then run: npm test`);
