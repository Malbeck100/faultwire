#!/usr/bin/env node
import { parseArgs } from "node:util";
import { MCP_SCENARIOS, runMcpProxy } from "./engine/mcp.js";
import { startFaultProxy } from "./engine/proxy.js";
import { getProvider, listProviders } from "./providers/index.js";
import { getScenario, listScenarios } from "./scenarios/index.js";
import type { McpFaultScenarioId } from "./types.js";
import { ansi, padRight } from "./ui.js";

const VERSION = "0.3.0";

function printHelp(): void {
  console.log(`
${ansi.bold(ansi.cyan("faultwire"))} ${ansi.dim(`v${VERSION}`)} — Deterministic chaos & fault-injection proxy for LLM HTTP/SSE APIs and MCP stdio servers

${ansi.bold("USAGE")}
  faultwire <command> [options]

${ansi.bold("COMMANDS")}
  ${ansi.cyan("proxy")}       Start a local HTTP/SSE fault-injection proxy for Anthropic/OpenAI/Gemini/Ollama
  ${ansi.cyan("mcp")}         Wrap any MCP stdio server and inject deterministic JSON-RPC 2.0 faults
  ${ansi.cyan("smoke")}       Run an instant self-contained demo of a provider + fault scenario (zero setup)
  ${ansi.cyan("providers")}   List all supported LLM provider adapters
  ${ansi.cyan("scenarios")}   List all built-in HTTP/SSE and MCP fault scenarios

${ansi.bold("EXAMPLES")}
  ${ansi.dim("# Test Anthropic retry logic offline ($0 cost): fail first 2 with 529, succeed on 3rd")}
  faultwire proxy --provider anthropic --scenario overloaded-529 --fail-first 2 --offline

  ${ansi.dim("# Inject mid-stream SSE socket drops in front of live OpenAI API")}
  faultwire proxy --provider openai --scenario sse-drop-mid-stream --every 2

  ${ansi.dim("# Wrap any MCP stdio server to test tool-call failures or mid-call server crashes")}
  faultwire mcp --scenario tool-error --fail-first 1 --match-tool read_file -- node my-mcp.js

  ${ansi.dim("# Watch an authentic Anthropic truncated tool-call SSE stream in 1 second")}
  faultwire smoke --provider anthropic --scenario truncated-tool-json

Run ${ansi.bold("faultwire <command> --help")} for command-specific flags.
`);
}

async function cmdProviders(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) {
    console.log("Usage: faultwire providers [--json]");
    return 0;
  }

  const providers = listProviders();
  if (values.json) {
    console.log(
      JSON.stringify(
        providers.map((p) => ({
          id: p.id,
          name: p.name,
          aliases: p.aliases ?? [],
          defaultUpstream: p.defaultUpstream,
          baseUrlEnvVar: p.baseUrlEnvVar,
          streamContentType: p.streamContentType,
          docsUrl: p.docsUrl,
        })),
        null,
        2,
      ),
    );
    return 0;
  }

  console.log(ansi.bold("\nSupported LLM Providers\n"));
  for (const p of providers) {
    const aliasText = p.aliases?.length ? ansi.dim(` (aliases: ${p.aliases.join(", ")})`) : "";
    console.log(`  ${ansi.cyan(padRight(p.id, 14))}${ansi.bold(p.name)}${aliasText}`);
    console.log(`  ${" ".repeat(14)}${ansi.dim(`Env: ${p.baseUrlEnvVar}  Upstream: ${p.defaultUpstream}`)}`);
    console.log();
  }
  return 0;
}

async function cmdScenarios(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) {
    console.log("Usage: faultwire scenarios [--json]");
    return 0;
  }

  const scenarios = listScenarios();
  if (values.json) {
    console.log(
      JSON.stringify(
        {
          http: scenarios.map((s) => ({
            id: s.id,
            name: s.name,
            aliases: s.aliases ?? [],
            description: s.description,
          })),
          mcp: MCP_SCENARIOS,
        },
        null,
        2,
      ),
    );
    return 0;
  }

  console.log(ansi.bold("\nHTTP / SSE Fault Scenarios (faultwire proxy)\n"));
  for (const s of scenarios) {
    console.log(`  ${ansi.cyan(padRight(s.id, 24))}${s.description}`);
  }

  console.log(ansi.bold("\nMCP stdio Fault Scenarios (faultwire mcp)\n"));
  for (const s of MCP_SCENARIOS) {
    console.log(`  ${ansi.magenta(padRight(s.id, 24))}${s.description}`);
  }
  console.log();
  return 0;
}

async function cmdProxy(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      provider: { type: "string", short: "p", default: "anthropic" },
      scenario: { type: "string", short: "s", default: "rate-limit-429" },
      port: { type: "string", default: "8787" },
      host: { type: "string", default: "127.0.0.1" },
      offline: { type: "boolean", default: false },
      upstream: { type: "string", short: "u" },
      "fail-first": { type: "string" },
      every: { type: "string" },
      probability: { type: "string" },
      seed: { type: "string" },
      "path-prefix": { type: "string" },
      "retry-after": { type: "string" },
      "delay-ms": { type: "string" },
      "chunk-delay-ms": { type: "string" },
      "drop-after-chunks": { type: "string" },
      "tool-name": { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.help) {
    console.log(`
Usage: faultwire proxy [options]

Options:
  -p, --provider <id>          anthropic | openai | gemini | ollama (default: anthropic)
  -s, --scenario <id>          Fault scenario ID (default: rate-limit-429)
      --port <port>            Listen port (default: 8787)
      --host <host>            Bind host (default: 127.0.0.1)
      --offline                Serve provider-accurate mock responses on pass-through ($0 CI)
  -u, --upstream <url>         Custom upstream URL (defaults to provider's official API)
      --fail-first <N>         Inject faults only on the first N requests, then pass through
      --every <N>              Inject a fault every Nth request
      --probability <0..1>     Probabilistic fault injection rate
      --seed <int>             Deterministic PRNG seed for --probability (default: 42)
      --path-prefix <prefix>   Only inject faults on paths starting with prefix
      --retry-after <sec>      Retry-After header value for 429/529 (default: 1)
      --delay-ms <ms>          Delay for slow-ttft scenario (default: 1500)
      --chunk-delay-ms <ms>    Per-chunk stream delay in ms
      --drop-after-chunks <N>  Chunks to emit before socket drop in sse-drop-mid-stream
      --tool-name <name>       Tool name for truncated-tool-json (default: read_file)

Control endpoints:
  GET  /_faultwire/stats       JSON telemetry (totalRequests, faultsInjected, events)
  POST /_faultwire/reset       Reset counters and PRNG state between test cases
`);
    return 0;
  }

  const provider = getProvider(values.provider!);
  const scenario = getScenario(values.scenario!);

  const running = await startFaultProxy({
    provider: provider.id,
    scenario: scenario.id,
    host: values.host,
    port: Number(values.port),
    offline: values.offline,
    upstream: values.upstream,
    failFirst: values["fail-first"] !== undefined ? Number(values["fail-first"]) : undefined,
    every: values.every !== undefined ? Number(values.every) : undefined,
    probability: values.probability !== undefined ? Number(values.probability) : undefined,
    seed: values.seed !== undefined ? Number(values.seed) : undefined,
    pathPrefix: values["path-prefix"],
    scenarioConfig: {
      retryAfterSeconds:
        values["retry-after"] !== undefined ? Number(values["retry-after"]) : undefined,
      delayMs: values["delay-ms"] !== undefined ? Number(values["delay-ms"]) : undefined,
      chunkDelayMs:
        values["chunk-delay-ms"] !== undefined ? Number(values["chunk-delay-ms"]) : undefined,
      dropAfterChunks:
        values["drop-after-chunks"] !== undefined
          ? Number(values["drop-after-chunks"])
          : undefined,
      toolName: values["tool-name"],
    },
    onEvent: (ev) => {
      const badge = ev.injected ? ansi.red("FAULT") : ansi.green("PASS ");
      console.log(
        `  #${padRight(String(ev.requestNumber), 3)} ${badge} ${ev.method} ${ev.path} → ${ev.actionSummary} ${ansi.dim(`(${ev.durationMs}ms)`)}`,
      );
    },
  });

  const modeLabel = values.offline
    ? ansi.green("OFFLINE MOCK ($0)")
    : ansi.yellow(`UPSTREAM (${values.upstream ?? provider.defaultUpstream})`);
  console.log(`\n${ansi.bold(ansi.cyan("faultwire proxy"))} running on ${ansi.bold(running.url)}`);
  console.log(`  Provider: ${provider.name}`);
  console.log(`  Scenario: ${ansi.yellow(scenario.id)} — ${scenario.description}`);
  console.log(`  Mode:     ${modeLabel}`);
  console.log(`  Stats:    ${running.url}/_faultwire/stats`);
  console.log(`\n  Point your SDK at it:`);
  console.log(`  ${ansi.bold(`${provider.baseUrlEnvVar}=${running.url}`)}\n`);

  await new Promise<void>((resolve) => {
    process.on("SIGINT", async () => {
      await running.close();
      resolve();
    });
    process.on("SIGTERM", async () => {
      await running.close();
      resolve();
    });
  });
  return 0;
}

async function cmdMcp(args: string[]): Promise<number> {
  const dashIdx = args.indexOf("--");
  const flagArgs = dashIdx === -1 ? args : args.slice(0, dashIdx);
  const cmdArgs = dashIdx === -1 ? [] : args.slice(dashIdx + 1);

  const { values } = parseArgs({
    args: flagArgs,
    options: {
      scenario: { type: "string", short: "s", default: "tool-error" },
      "fail-first": { type: "string" },
      "match-method": { type: "string" },
      "match-tool": { type: "string" },
      "delay-ms": { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.help || cmdArgs.length === 0) {
    console.error(`
Usage: faultwire mcp --scenario <id> [options] -- <mcp-server-command> [args...]

Wraps any MCP stdio server transparently (stderr logs only; stdout stays pure JSON-RPC 2.0).

Options:
  -s, --scenario <id>       tool-error | tool-is-error | malformed-jsonrpc | slow-tool |
                            tool-timeout | crash-mid-call | schema-drift
      --fail-first <N>      Inject faults only on the first N matching calls
      --match-method <m>    JSON-RPC method filter (default: tools/call)
      --match-tool <name>   Only fault calls to a specific MCP tool name
      --delay-ms <ms>       Delay in ms for slow-tool (default: 1500)

Example:
  faultwire mcp --scenario tool-error --fail-first 1 --match-tool read_file -- node server.js
`);
    return values.help ? 0 : 1;
  }

  const validIds = new Set(MCP_SCENARIOS.map((s) => s.id));
  const scenario = values.scenario as McpFaultScenarioId;
  if (!validIds.has(scenario)) {
    throw new Error(
      `Unknown MCP scenario "${values.scenario}". Available: ${MCP_SCENARIOS.map((s) => s.id).join(", ")}`,
    );
  }

  return await runMcpProxy({
    command: cmdArgs[0]!,
    args: cmdArgs.slice(1),
    scenario,
    failFirst: values["fail-first"] !== undefined ? Number(values["fail-first"]) : undefined,
    matchMethod: values["match-method"],
    matchTool: values["match-tool"],
    delayMs: values["delay-ms"] !== undefined ? Number(values["delay-ms"]) : undefined,
    onLog: (msg) => console.error(msg),
  });
}

async function cmdSmoke(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      provider: { type: "string", short: "p", default: "anthropic" },
      scenario: { type: "string", short: "s", default: "overloaded-529" },
      "fail-first": { type: "string", default: "2" },
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.help) {
    console.log(
      "Usage: faultwire smoke [--provider anthropic] [--scenario overloaded-529] [--fail-first 2] [--json]",
    );
    return 0;
  }

  const failFirst = Number(values["fail-first"]);
  const provider = getProvider(values.provider!);
  const scenario = getScenario(values.scenario!);

  const proxy = await startFaultProxy({
    provider: provider.id,
    scenario: scenario.id,
    port: 0,
    offline: true,
    failFirst,
    scenarioConfig: { delayMs: 80, chunkDelayMs: 5 },
  });

  const attempts: Array<{
    attempt: number;
    status?: number;
    injected: boolean;
    bodyPreview?: string;
    error?: string;
  }> = [];

  try {
    const endpointPath =
      provider.id === "anthropic"
        ? "/v1/messages"
        : provider.id === "openai"
          ? "/v1/chat/completions"
          : provider.id === "gemini"
            ? "/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse"
            : "/api/chat";

    const totalAttempts = failFirst + 1;
    for (let i = 1; i <= totalAttempts; i++) {
      try {
        const res = await fetch(`${proxy.url}${endpointPath}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: "demo-model",
            stream: scenario.id.includes("sse") || scenario.id.includes("tool") || scenario.id === "partial-utf8-chunk",
          }),
        });
        const text = await res.text();
        attempts.push({
          attempt: i,
          status: res.status,
          injected: res.headers.get("x-faultwire-injected") === "true",
          bodyPreview: text.slice(0, 180).replace(/\n/g, "\\n"),
        });
      } catch (err) {
        attempts.push({
          attempt: i,
          injected: true,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const stats = proxy.stats();
    if (values.json) {
      console.log(JSON.stringify({ provider: provider.id, scenario: scenario.id, attempts, stats }, null, 2));
      return 0;
    }

    console.log(
      `\n${ansi.bold("faultwire smoke")} ${ansi.cyan(provider.id)} × ${ansi.yellow(scenario.id)} ${ansi.dim(`(fail-first=${failFirst}, offline)`)}\n`,
    );
    for (const a of attempts) {
      if (a.error) {
        console.log(`  #${a.attempt} ${ansi.red("SOCKET DROP")} ${a.error}`);
      } else {
        const tag = a.injected ? ansi.red(`FAULT HTTP ${a.status}`) : ansi.green(`OK    HTTP ${a.status}`);
        console.log(`  #${a.attempt} ${tag}  ${ansi.dim(a.bodyPreview ?? "")}`);
      }
    }
    console.log(
      `\n  Stats: ${stats.totalRequests} total, ${stats.faultsInjected} faults injected, ${stats.passedThrough} succeeded\n`,
    );
    return 0;
  } finally {
    await proxy.close();
  }
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === "-h" || command === "--help" || command === "help") {
    printHelp();
    process.exit(0);
  }
  if (command === "-v" || command === "--version") {
    console.log(VERSION);
    process.exit(0);
  }

  let code = 0;
  switch (command) {
    case "providers":
      code = await cmdProviders(rest);
      break;
    case "scenarios":
      code = await cmdScenarios(rest);
      break;
    case "proxy":
      code = await cmdProxy(rest);
      break;
    case "mcp":
      code = await cmdMcp(rest);
      break;
    case "smoke":
      code = await cmdSmoke(rest);
      break;
    default:
      console.error(ansi.red(`Unknown command "${command}". Run "faultwire --help" for usage.`));
      code = 1;
  }

  process.exit(code);
}

main().catch((err) => {
  console.error(ansi.red(`Error: ${err instanceof Error ? err.message : String(err)}`));
  process.exit(1);
});
