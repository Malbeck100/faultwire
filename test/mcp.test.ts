import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { describe, it } from "node:test";
import { attachMcpFaultPipe, type McpFaultScenarioId } from "../src/index.js";

function createMockMcpHarness(opts: {
  scenario: McpFaultScenarioId;
  failFirst?: number;
  matchTool?: string;
  delayMs?: number;
}) {
  const clientIn = new PassThrough();
  const clientOut = new PassThrough();
  const serverIn = new PassThrough();
  const serverOut = new PassThrough();
  let serverKilled = false;

  // Minimal in-memory MCP JSON-RPC 2.0 server
  let buf = "";
  serverIn.on("data", (chunk: Buffer) => {
    buf += chunk.toString("utf8");
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line) as { id?: number; method?: string; params?: { name?: string } };
      if (msg.method === "tools/list") {
        serverOut.write(
          `${JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              tools: [
                {
                  name: "read_file",
                  inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
                },
              ],
            },
          })}\n`,
        );
      } else if (msg.method === "tools/call") {
        serverOut.write(
          `${JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              content: [{ type: "text", text: `ok:${msg.params?.name ?? "unknown"}` }],
            },
          })}\n`,
        );
      }
    }
  });

  const pipe = attachMcpFaultPipe({
    clientIn,
    clientOut,
    serverIn,
    serverOut,
    killServer: () => {
      serverKilled = true;
    },
    scenario: opts.scenario,
    failFirst: opts.failFirst,
    matchTool: opts.matchTool,
    delayMs: opts.delayMs,
  });

  const received: string[] = [];
  let outBuf = "";
  const waiters: Array<() => void> = [];
  clientOut.on("data", (chunk: Buffer) => {
    outBuf += chunk.toString("utf8");
    const lines = outBuf.split("\n");
    outBuf = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      received.push(line);
      while (waiters.length > 0) waiters.shift()!();
    }
  });

  async function nextLine(timeoutMs = 1000): Promise<string> {
    if (received.length > 0) return received.shift()!;
    return await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Timed out waiting for MCP response")), timeoutMs);
      waiters.push(() => {
        clearTimeout(timer);
        resolve(received.shift()!);
      });
    });
  }

  return {
    send: (msg: unknown) => clientIn.write(`${JSON.stringify(msg)}\n`),
    nextLine,
    wasKilled: () => serverKilled,
    getInjectedCount: pipe.getInjectedCount,
    close: () => {
      clientIn.end();
      serverOut.end();
    },
  };
}

describe("MCP stdio JSON-RPC 2.0 fault-injection pipe", () => {
  it("injects tool-error on failFirst=1 and passes through subsequent calls + filters by matchTool", async () => {
    const h = createMockMcpHarness({
      scenario: "tool-error",
      failFirst: 1,
      matchTool: "read_file",
    });

    try {
      // Unmatched tool passes straight through
      h.send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_dir" } });
      const r1 = JSON.parse(await h.nextLine()) as { result?: { content: Array<{ text: string }> } };
      assert.equal(r1.result?.content[0]?.text, "ok:list_dir");

      // First matched tool call gets JSON-RPC -32603 fault
      h.send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "read_file" } });
      const r2 = JSON.parse(await h.nextLine()) as { error?: { code: number } };
      assert.equal(r2.error?.code, -32603);

      // Second matched tool call succeeds after failFirst=1
      h.send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "read_file" } });
      const r3 = JSON.parse(await h.nextLine()) as { result?: { content: Array<{ text: string }> } };
      assert.equal(r3.result?.content[0]?.text, "ok:read_file");
      assert.equal(h.getInjectedCount(), 1);
    } finally {
      h.close();
    }
  });

  it("injects MCP CallToolResult isError: true in tool-is-error", async () => {
    const h = createMockMcpHarness({ scenario: "tool-is-error" });
    try {
      h.send({ jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "read_file" } });
      const r = JSON.parse(await h.nextLine()) as { result: { isError: boolean } };
      assert.equal(r.result.isError, true);
    } finally {
      h.close();
    }
  });

  it("emits unparseable truncated JSON frame in malformed-jsonrpc", async () => {
    const h = createMockMcpHarness({ scenario: "malformed-jsonrpc" });
    try {
      h.send({ jsonrpc: "2.0", id: 11, method: "tools/call", params: { name: "read_file" } });
      const raw = await h.nextLine();
      assert.throws(() => JSON.parse(raw));
    } finally {
      h.close();
    }
  });

  it("kills the downstream server in crash-mid-call", async () => {
    const h = createMockMcpHarness({ scenario: "crash-mid-call" });
    try {
      h.send({ jsonrpc: "2.0", id: 12, method: "tools/call", params: { name: "read_file" } });
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(h.wasKilled(), true);
    } finally {
      h.close();
    }
  });

  it("mutates tools/list schemas in schema-drift", async () => {
    const h = createMockMcpHarness({ scenario: "schema-drift" });
    try {
      h.send({ jsonrpc: "2.0", id: 13, method: "tools/list" });
      const r = JSON.parse(await h.nextLine()) as {
        result: { tools: Array<{ inputSchema: { required: string[] } }> };
      };
      assert.ok(r.result.tools[0]!.inputSchema.required.includes("faultwire_unexpected_required_field"));
    } finally {
      h.close();
    }
  });
});
