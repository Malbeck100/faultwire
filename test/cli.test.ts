import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import { describe, it } from "node:test";
import { promisify } from "node:util";
import { BUILTIN_PROVIDERS, BUILTIN_SCENARIOS, MCP_SCENARIOS } from "../src/index.js";

const execFileAsync = promisify(execFile);
const CLI_PATH = path.resolve(process.cwd(), "dist", "cli.js");

async function runCli(args: string[]): Promise<{ stdout: string; stderr: string; code: number }> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_PATH, ...args], {
      env: { ...process.env, NO_COLOR: "1" },
    });
    return { stdout, stderr, code: 0 };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; code?: number };
    return { stdout: e.stdout ?? "", stderr: e.stderr ?? "", code: e.code ?? 1 };
  }
}

describe("CLI end-to-end", () => {
  it("lists providers dynamically as JSON", async () => {
    const { stdout, code } = await runCli(["providers", "--json"]);
    assert.equal(code, 0);
    const parsed = JSON.parse(stdout) as Array<{ id: string }>;
    assert.equal(parsed.length, BUILTIN_PROVIDERS.length);
    assert.ok(parsed.some((p) => p.id === "anthropic"));
  });

  it("lists HTTP and MCP scenarios dynamically as JSON", async () => {
    const { stdout, code } = await runCli(["scenarios", "--json"]);
    assert.equal(code, 0);
    const parsed = JSON.parse(stdout) as { http: unknown[]; mcp: unknown[] };
    assert.equal(parsed.http.length, BUILTIN_SCENARIOS.length);
    assert.equal(parsed.mcp.length, MCP_SCENARIOS.length);
  });

  it("runs smoke demo cleanly against anthropic + overloaded-529", async () => {
    const { stdout, code } = await runCli([
      "smoke",
      "--provider",
      "anthropic",
      "--scenario",
      "overloaded-529",
      "--fail-first",
      "2",
      "--json",
    ]);
    assert.equal(code, 0);
    const parsed = JSON.parse(stdout) as {
      attempts: Array<{ status: number; injected: boolean }>;
      stats: { faultsInjected: number; passedThrough: number };
    };
    assert.equal(parsed.attempts.length, 3);
    assert.equal(parsed.attempts[0]?.status, 529);
    assert.equal(parsed.attempts[1]?.status, 529);
    assert.equal(parsed.attempts[2]?.status, 200);
    assert.equal(parsed.stats.faultsInjected, 2);
    assert.equal(parsed.stats.passedThrough, 1);
  });
});
