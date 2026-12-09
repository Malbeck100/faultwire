import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BUILTIN_PROVIDERS,
  BUILTIN_SCENARIOS,
  getScenario,
  listScenarios,
} from "../src/index.js";

describe("Scenario registry & universal contract", () => {
  it("lists all built-in scenarios dynamically and resolves aliases", () => {
    const ids = listScenarios().map((s) => s.id);
    assert.deepEqual(
      ids,
      BUILTIN_SCENARIOS.map((s) => s.id),
    );
    assert.equal(getScenario("429").id, "rate-limit-429");
    assert.equal(getScenario("529").id, "overloaded-529");
    assert.equal(getScenario("sse-drop").id, "sse-drop-mid-stream");
    assert.throws(() => getScenario("nope"), /Unknown fault scenario/);
  });

  for (const scenario of BUILTIN_SCENARIOS) {
    it(`executes ${scenario.id} cleanly across every built-in provider`, () => {
      for (const provider of BUILTIN_PROVIDERS) {
        for (const streaming of [false, true]) {
          const action = scenario.execute({
            provider,
            method: "POST",
            url: "/v1/messages",
            headers: {},
            bodyText: JSON.stringify({ model: "demo", stream: streaming }),
            streaming,
            model: "demo",
            requestNumber: 1,
            config: { delayMs: 25, retryAfterSeconds: 2 },
          });
          assert.ok(action.summary.length > 0);
          assert.ok(
            ["response", "stream", "upstream_stream_drop", "drop_connection"].includes(action.type),
          );
        }
      }
    });
  }
});
