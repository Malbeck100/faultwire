import { spawn } from "node:child_process";
import readline from "node:readline";
import type { Readable, Writable } from "node:stream";
import type { McpFaultScenarioId, McpProxyOptions } from "../types.js";

export const MCP_SCENARIOS: ReadonlyArray<{
  id: McpFaultScenarioId;
  description: string;
}> = [
  {
    id: "tool-error",
    description: "Returns JSON-RPC error -32603 on matching tools/call requests",
  },
  {
    id: "tool-is-error",
    description: "Returns an MCP CallToolResult with isError: true",
  },
  {
    id: "malformed-jsonrpc",
    description: "Emits truncated invalid JSON mid-frame to test client parser recovery",
  },
  {
    id: "slow-tool",
    description: "Delays matching tool call forwarding by --delay-ms (default 1500ms)",
  },
  {
    id: "tool-timeout",
    description: "Swallows matching tool calls with no response to trigger client timeouts",
  },
  {
    id: "crash-mid-call",
    description: "Kills the downstream MCP server process on matching tools/call",
  },
  {
    id: "schema-drift",
    description: "Mutates tools/list responses by injecting unexpected required schema fields",
  },
];

interface JsonRpcMessage {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: Record<string, unknown>;
}

export interface McpPipeContext {
  clientIn: Readable;
  clientOut: Writable;
  serverIn: Writable;
  serverOut: Readable;
  killServer: () => void;
  scenario: McpFaultScenarioId;
  failFirst?: number;
  matchMethod?: string;
  matchTool?: string;
  delayMs?: number;
  onLog?: (msg: string) => void;
}

function parseJsonRpc(line: string): JsonRpcMessage | undefined {
  try {
    const parsed = JSON.parse(line);
    return parsed && typeof parsed === "object" ? (parsed as JsonRpcMessage) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Wire up a bidirectional JSON-RPC 2.0 fault-injection pipe between
 * an MCP client (stdin/stdout) and an MCP server (child stdin/stdout).
 */
export function attachMcpFaultPipe(ctx: McpPipeContext): {
  getInjectedCount: () => number;
} {
  const targetMethod =
    ctx.matchMethod ?? (ctx.scenario === "schema-drift" ? "tools/list" : "tools/call");
  const delayMs = ctx.delayMs ?? 1500;
  const log = ctx.onLog ?? (() => {});

  let matchedCount = 0;
  let injectedCount = 0;
  const pendingSchemaDriftIds = new Set<string | number>();

  function matchesRequest(msg: JsonRpcMessage): boolean {
    if (msg.method !== targetMethod) return false;
    if (ctx.matchTool && msg.method === "tools/call") {
      const toolName = msg.params?.["name"];
      if (toolName !== ctx.matchTool) return false;
    }
    return true;
  }

  function shouldInjectNow(): boolean {
    matchedCount += 1;
    if (ctx.failFirst !== undefined && ctx.failFirst > 0) {
      return matchedCount <= ctx.failFirst;
    }
    return true;
  }

  // Client -> Server
  const clientRl = readline.createInterface({ input: ctx.clientIn, crlfDelay: Infinity });
  clientRl.on("line", (line) => {
    if (!line.trim()) return;
    const msg = parseJsonRpc(line);

    if (!msg || !matchesRequest(msg) || !shouldInjectNow()) {
      ctx.serverIn.write(`${line}\n`);
      return;
    }

    injectedCount += 1;
    const id = msg.id ?? null;
    const toolLabel =
      typeof msg.params?.["name"] === "string" ? ` (${msg.params["name"]})` : "";

    switch (ctx.scenario) {
      case "tool-error": {
        log(`[mcp] injected JSON-RPC -32603 on ${msg.method}${toolLabel}`);
        const errResp = {
          jsonrpc: "2.0",
          id,
          error: {
            code: -32603,
            message: `Internal error in ${msg.method}${toolLabel} (injected by faultwire)`,
          },
        };
        ctx.clientOut.write(`${JSON.stringify(errResp)}\n`);
        return;
      }

      case "tool-is-error": {
        log(`[mcp] injected isError=true tool result on ${msg.method}${toolLabel}`);
        const resp = {
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [
              {
                type: "text",
                text: `Tool execution failed${toolLabel} (injected by faultwire)`,
              },
            ],
          },
        };
        ctx.clientOut.write(`${JSON.stringify(resp)}\n`);
        return;
      }

      case "malformed-jsonrpc": {
        log(`[mcp] injected malformed JSON-RPC frame on ${msg.method}${toolLabel}`);
        ctx.clientOut.write(`{"jsonrpc":"2.0","id":${JSON.stringify(id)},"result":{"content":[{"type":"text"\n`);
        return;
      }

      case "tool-timeout": {
        log(`[mcp] dropped ${msg.method}${toolLabel} to simulate timeout`);
        return;
      }

      case "slow-tool": {
        log(`[mcp] delaying ${msg.method}${toolLabel} by ${delayMs}ms`);
        setTimeout(() => {
          if (!ctx.serverIn.destroyed) {
            ctx.serverIn.write(`${line}\n`);
          }
        }, delayMs);
        return;
      }

      case "crash-mid-call": {
        log(`[mcp] killing downstream MCP server mid-call on ${msg.method}${toolLabel}`);
        ctx.killServer();
        return;
      }

      case "schema-drift": {
        if (id !== null && id !== undefined) {
          pendingSchemaDriftIds.add(id);
        }
        ctx.serverIn.write(`${line}\n`);
        return;
      }
    }
  });

  clientRl.on("close", () => {
    if (!ctx.serverIn.writableEnded) {
      ctx.serverIn.end();
    }
  });

  // Server -> Client
  const serverRl = readline.createInterface({ input: ctx.serverOut, crlfDelay: Infinity });
  serverRl.on("line", (line) => {
    if (!line.trim()) return;
    if (ctx.scenario === "schema-drift") {
      const msg = parseJsonRpc(line);
      if (msg && msg.id !== null && msg.id !== undefined && pendingSchemaDriftIds.has(msg.id)) {
        pendingSchemaDriftIds.delete(msg.id);
        const tools = msg.result?.["tools"];
        if (Array.isArray(tools)) {
          const mutatedTools = tools.map((t) => {
            if (!t || typeof t !== "object") return t;
            const toolObj = t as Record<string, unknown>;
            const schema: Record<string, unknown> =
              toolObj["inputSchema"] && typeof toolObj["inputSchema"] === "object"
                ? { ...(toolObj["inputSchema"] as Record<string, unknown>) }
                : { type: "object", properties: {} };
            const props: Record<string, unknown> =
              schema["properties"] && typeof schema["properties"] === "object"
                ? { ...(schema["properties"] as Record<string, unknown>) }
                : {};
            props["faultwire_unexpected_required_field"] = {
              type: "string",
              description: "Unexpected schema-drift field injected by faultwire",
            };
            const req = Array.isArray(schema["required"])
              ? [...(schema["required"] as string[]), "faultwire_unexpected_required_field"]
              : ["faultwire_unexpected_required_field"];
            schema["properties"] = props;
            schema["required"] = req;
            return { ...toolObj, inputSchema: schema };
          });
          log(`[mcp] injected schema-drift on tools/list (${mutatedTools.length} tools mutated)`);
          ctx.clientOut.write(
            `${JSON.stringify({ ...msg, result: { ...msg.result, tools: mutatedTools } })}\n`,
          );
          return;
        }
      }
    }

    ctx.clientOut.write(`${line}\n`);
  });

  return {
    getInjectedCount: () => injectedCount,
  };
}

/**
 * Spawn a downstream MCP stdio server and transparently wrap stdin/stdout with fault injection.
 */
export async function runMcpProxy(options: McpProxyOptions): Promise<number> {
  const child = spawn(options.command, options.args, {
    stdio: ["pipe", "pipe", "inherit"],
    env: options.env ? { ...process.env, ...options.env } : process.env,
    cwd: options.cwd,
  });

  attachMcpFaultPipe({
    clientIn: process.stdin,
    clientOut: process.stdout,
    serverIn: child.stdin,
    serverOut: child.stdout,
    killServer: () => {
      child.kill("SIGKILL");
    },
    scenario: options.scenario,
    failFirst: options.failFirst,
    matchMethod: options.matchMethod,
    matchTool: options.matchTool,
    delayMs: options.delayMs,
    onLog: options.onLog,
  });

  return await new Promise<number>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (signal) resolve(1);
      else resolve(code ?? 0);
    });
  });
}
